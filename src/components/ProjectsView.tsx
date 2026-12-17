import React, { useMemo, useRef, useState } from 'react';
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
  Folder as FolderIcon,
  FolderPlus,
  FolderInput,
  Upload,
  CheckSquare,
  Square,
  Share2,
  Star,
  Loader2,
} from 'lucide-react';
import type { ExportFormat, Folder, Project } from '../types';
import { formatDateGerman, formatTimeShort } from '../utils/format';

interface ProjectsViewProps {
  projects: Project[];
  folders: Folder[];
  activeProjectId: string | null;
  busyMessage?: string | null;
  onCreateProject: (folderId: string | null) => void;
  onOpenProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onDeleteMultipleProjects: (projectIds: string[]) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveProjectsToFolder: (projectIds: string[], folderId: string | null) => void;
  onBatchImportFiles: (files: File[], folderId: string | null) => void;
  onBatchExportProjects: (projectIds: string[], format: ExportFormat) => void;
}

const ALL_FILTER = '__ALL__';
const UNFILED_FILTER = '__UNFILED__';

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  folders,
  activeProjectId,
  busyMessage,
  onCreateProject,
  onOpenProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onDeleteMultipleProjects,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveProjectsToFolder,
  onBatchImportFiles,
  onBatchExportProjects,
}) => {
  const [selectedFolderFilter, setSelectedFolderFilter] = useState<string>(ALL_FILTER);
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [draftFolderName, setDraftFolderName] = useState('');

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moveTargetIds, setMoveTargetIds] = useState<string[] | null>(null);
  const [showBatchExportMenu, setShowBatchExportMenu] = useState(false);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const batchImportInputRef = useRef<HTMLInputElement | null>(null);

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const activeCreateFolderId =
    selectedFolderFilter !== ALL_FILTER && selectedFolderFilter !== UNFILED_FILTER
      ? selectedFolderFilter
      : null;

  const visibleProjects = useMemo(() => {
    if (selectedFolderFilter === ALL_FILTER) return projects;
    if (selectedFolderFilter === UNFILED_FILTER) {
      return projects.filter((p) => !p.folderId || !folderMap.has(p.folderId));
    }
    return projects.filter((p) => p.folderId === selectedFolderFilter);
  }, [projects, selectedFolderFilter, folderMap]);

  const isBusy = Boolean(busyMessage);

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds([]);
    setShowBatchExportMenu(false);
    setConfirmBatchDelete(false);
  };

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

  const handleCreateFolderSubmit = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    onCreateFolder(trimmed);
    setNewFolderName('');
    setShowNewFolderInput(false);
  };

  const allVisibleSelected =
    visibleProjects.length > 0 && visibleProjects.every((p) => selectedIds.includes(p.id));

  return (
    <div
      data-testid="projects-menu-view"
      className="safe-top safe-bottom mx-auto flex h-full w-full max-w-lg flex-col px-4"
    >
      {/* Multi-file separate import input */}
      <input
        ref={batchImportInputRef}
        type="file"
        multiple
        accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac,.ogg,.opus,.webm,.caf,.aiff,.aif,.flac,.mp4,.mov,.3gp"
        data-testid="batch-import-input"
        className="hidden"
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length > 0) {
            onBatchImportFiles(list, activeCreateFolderId);
          }
          e.target.value = '';
        }}
      />

      {/* Header */}
      <header className="flex items-center justify-between gap-2 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
            style={{ backgroundColor: 'var(--accent-red)' }}
          >
            <Mic size={19} />
          </div>
          <div className="min-w-0">
            <h1 className="m-0 text-xl font-bold tracking-tight">VoiceCut</h1>
            <p className="m-0 truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
              {projects.length} {projects.length === 1 ? 'Aufnahme' : 'Aufnahmen'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="batch-import-btn"
            disabled={isBusy}
            onClick={() => batchImportInputRef.current?.click()}
            title="Mehrere Audios/Videos gleichzeitig als separate Aufnahmen importieren"
            className="flex h-9 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-transform active:scale-95 disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Upload size={14} />
            <span>Import</span>
          </button>

          {projects.length > 0 && (
            <button
              type="button"
              data-testid="toggle-select-mode-btn"
              disabled={isBusy}
              onClick={() => (selectionMode ? exitSelectionMode() : setSelectionMode(true))}
              className="flex h-9 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-transform active:scale-95 disabled:opacity-40"
              style={{
                backgroundColor: selectionMode ? 'var(--clip-teal)' : 'var(--bg-card)',
                borderColor: selectionMode ? 'var(--clip-teal-border)' : 'var(--border-subtle)',
                color: selectionMode ? '#ffffff' : 'var(--text-primary)',
              }}
            >
              <CheckSquare size={14} />
              <span>{selectionMode ? 'Fertig' : 'Auswählen'}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="new-project-btn"
            disabled={isBusy}
            onClick={() => onCreateProject(activeCreateFolderId)}
            className="flex h-9 items-center gap-1 rounded-full px-3.5 text-xs font-semibold text-white transition-transform active:scale-95 disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent-red)' }}
          >
            <Plus size={16} />
            <span>Neu</span>
          </button>
        </div>
      </header>

      {/* Folder Tabs Strip */}
      <div className="mb-2">
        <div
          className="timeline-scroll flex items-center gap-1.5 overflow-x-auto pb-1"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <button
            type="button"
            data-testid="folder-tab-all"
            onClick={() => setSelectedFolderFilter(ALL_FILTER)}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium"
            style={{
              backgroundColor:
                selectedFolderFilter === ALL_FILTER ? 'var(--bg-elevated)' : 'var(--bg-card)',
              borderColor:
                selectedFolderFilter === ALL_FILTER ? 'var(--accent-red)' : 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <span>Alle</span>
            <span className="text-[10px] opacity-70">({projects.length})</span>
          </button>

          <button
            type="button"
            data-testid="folder-tab-unfiled"
            onClick={() => setSelectedFolderFilter(UNFILED_FILTER)}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium"
            style={{
              backgroundColor:
                selectedFolderFilter === UNFILED_FILTER ? 'var(--bg-elevated)' : 'var(--bg-card)',
              borderColor:
                selectedFolderFilter === UNFILED_FILTER
                  ? 'var(--accent-red)'
                  : 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span>Ohne Ordner</span>
          </button>

          {folders.map((folder) => {
            const count = projects.filter((p) => p.folderId === folder.id).length;
            const active = selectedFolderFilter === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                data-testid={`folder-tab-${folder.id}`}
                onClick={() => setSelectedFolderFilter(folder.id)}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium"
                style={{
                  backgroundColor: active ? 'var(--clip-teal)' : 'var(--bg-card)',
                  borderColor: active ? 'var(--clip-teal-border)' : 'var(--border-subtle)',
                  color: active ? '#ffffff' : 'var(--text-primary)',
                }}
              >
                <FolderIcon size={12} />
                <span dir="auto" className="max-w-[120px] truncate">
                  {folder.name}
                </span>
                <span className="text-[10px] opacity-80">({count})</span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="add-folder-btn"
            onClick={() => setShowNewFolderInput((v) => !v)}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-dashed px-2.5 text-xs font-medium"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
            }}
          >
            <FolderPlus size={13} />
            <span>Ordner</span>
          </button>
        </div>

        {/* Create new folder inline */}
        {showNewFolderInput && (
          <div className="mt-1.5 flex items-center gap-1.5">
            <input
              type="text"
              dir="auto"
              data-testid="new-folder-input"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateFolderSubmit();
                if (e.key === 'Escape') setShowNewFolderInput(false);
              }}
              placeholder="Ordnername (z. B. TikTok, Favoriten …)"
              autoFocus
              className="h-9 flex-1 rounded-xl border px-3 text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="button"
              data-testid="confirm-new-folder-btn"
              onClick={handleCreateFolderSubmit}
              className="flex h-9 items-center justify-center rounded-xl px-3 text-xs font-semibold text-white"
              style={{ backgroundColor: 'var(--clip-teal)' }}
            >
              Anlegen
            </button>
            <button
              type="button"
              onClick={() => setShowNewFolderInput(false)}
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Active custom folder rename/delete bar */}
        {activeCreateFolderId && folderMap.has(activeCreateFolderId) && (
          <div
            className="mt-1.5 flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--bg-card)' }}
          >
            {editingFolderId === activeCreateFolderId ? (
              <div className="flex flex-1 items-center gap-1.5">
                <input
                  type="text"
                  dir="auto"
                  value={draftFolderName}
                  onChange={(e) => setDraftFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && draftFolderName.trim()) {
                      onRenameFolder(activeCreateFolderId, draftFolderName.trim());
                      setEditingFolderId(null);
                    }
                  }}
                  autoFocus
                  className="h-7 flex-1 rounded-lg border px-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (draftFolderName.trim()) {
                      onRenameFolder(activeCreateFolderId, draftFolderName.trim());
                    }
                    setEditingFolderId(null);
                  }}
                  className="rounded-lg px-2 py-1 text-[11px] font-semibold text-white"
                  style={{ backgroundColor: 'var(--clip-teal)' }}
                >
                  OK
                </button>
              </div>
            ) : (
              <>
                <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-secondary)' }}>
                  <FolderIcon size={13} />
                  <span>Ordner: {folderMap.get(activeCreateFolderId)!.name}</span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFolderId(activeCreateFolderId);
                      setDraftFolderName(folderMap.get(activeCreateFolderId)!.name);
                    }}
                    className="rounded-lg px-2 py-1 text-[11px]"
                    style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                  >
                    Umbenennen
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteFolder(activeCreateFolderId);
                      setSelectedFolderFilter(ALL_FILTER);
                    }}
                    className="rounded-lg px-2 py-1 text-[11px]"
                    style={{ backgroundColor: 'rgba(240, 50, 75, 0.12)', color: 'var(--accent-red)' }}
                  >
                    Ordner entfernen
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Busy Progress Banner (Batch Import or Batch Export) */}
      {busyMessage && (
        <div
          role="status"
          className="mb-2 flex items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-medium"
          style={{
            backgroundColor: 'rgba(44, 156, 144, 0.14)',
            borderColor: 'rgba(44, 156, 144, 0.35)',
            color: 'var(--clip-teal-border)',
          }}
        >
          <Loader2 size={15} className="shrink-0 animate-spin" />
          <span>{busyMessage}</span>
        </div>
      )}

      {/* Selection Header Bar */}
      {selectionMode && visibleProjects.length > 0 && (
        <div
          className="mb-2 flex items-center justify-between rounded-xl px-3 py-1.5 text-xs"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          <span className="font-semibold">
            {selectedIds.length} ausgewählt
          </span>
          <button
            type="button"
            data-testid="select-all-btn"
            onClick={() => {
              if (allVisibleSelected) {
                setSelectedIds([]);
              } else {
                setSelectedIds(visibleProjects.map((p) => p.id));
              }
            }}
            className="font-semibold"
            style={{ color: 'var(--clip-teal-border)' }}
          >
            {allVisibleSelected ? 'Keine auswählen' : 'Alle auswählen'}
          </button>
        </div>
      )}

      {/* Project List */}
      <div className="flex-1 space-y-2.5 overflow-y-auto pb-6">
        {visibleProjects.length === 0 ? (
          <div
            className="mt-8 rounded-3xl border border-dashed p-8 text-center"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <p className="m-0 text-sm font-medium">
              {selectedFolderFilter === ALL_FILTER
                ? 'Noch keine Aufnahmen vorhanden.'
                : 'In diesem Ordner sind noch keine Aufnahmen.'}
            </p>
            <p className="m-0 mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              Tippe oben auf „Neu“ zum Aufnehmen oder auf „Import“, um mehrere Dateien gleichzeitig zu laden.
            </p>
          </div>
        ) : (
          visibleProjects.map((project) => {
            const isActive = project.id === activeProjectId;
            const isEditing = editingId === project.id;
            const isConfirmingDelete = confirmDeleteId === project.id;
            const isSelected = selectedIds.includes(project.id);
            const folder = project.folderId ? folderMap.get(project.folderId) : undefined;
            const starCount = project.bookmarks?.length ?? 0;

            return (
              <div
                key={project.id}
                data-testid={`project-card-${project.id}`}
                className="rounded-2xl border p-3.5 transition-colors"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: isSelected
                    ? 'var(--accent-red)'
                    : isActive
                      ? 'var(--clip-teal-border)'
                      : 'var(--border-subtle)',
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
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectionMode) {
                        toggleSelectId(project.id);
                      } else {
                        onOpenProject(project.id);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    {selectionMode && (
                      <span
                        className="mr-1 flex shrink-0 items-center"
                        style={{
                          color: isSelected ? 'var(--accent-red)' : 'var(--text-muted)',
                        }}
                      >
                        {isSelected ? <CheckSquare size={20} /> : <Square size={20} />}
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span dir="auto" className="truncate text-base font-semibold">
                          {project.name}
                        </span>
                        {folder && selectedFolderFilter === ALL_FILTER && (
                          <span
                            className="flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            <FolderIcon size={9} />
                            <span className="max-w-[72px] truncate">{folder.name}</span>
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
                        {starCount > 0 && (
                          <span className="flex items-center gap-0.5 font-semibold" style={{ color: '#f5b82e' }}>
                            <Star size={11} fill="#f5b82e" color="#f5b82e" /> {starCount}
                          </span>
                        )}
                        <span>{formatDateGerman(project.createdAt)}</span>
                      </div>
                    </div>
                    {!selectionMode && (
                      <ChevronRight size={18} style={{ color: 'var(--text-muted)' }} />
                    )}
                  </button>
                )}

                {/* Per-card Action Strip (hidden in multi-select mode) */}
                {!isEditing && !selectionMode && (
                  <div
                    className="mt-3 flex flex-wrap items-center justify-end gap-1.5 border-t pt-2.5"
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
                          onClick={() => setMoveTargetIds([project.id])}
                          className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <FolderInput size={13} /> Ordner
                        </button>
                        <button
                          type="button"
                          onClick={() => startRename(project)}
                          className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Edit3 size={13} /> Name
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(project.id)}
                          className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Copy size={13} /> Kopie
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(project.id)}
                          aria-label="Projekt löschen"
                          className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium"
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

      {/* Multi-Select Bottom Action Bar */}
      {selectionMode && selectedIds.length > 0 && (
        <div
          data-testid="multi-action-bar"
          className="mb-2 space-y-2 rounded-2xl border p-2.5"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-strong)',
          }}
        >
          {showBatchExportMenu && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="batch-export-mp3-btn"
                disabled={isBusy}
                onClick={() => {
                  setShowBatchExportMenu(false);
                  onBatchExportProjects(selectedIds, 'mp3');
                }}
                className="flex-1 rounded-xl py-2 text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--clip-teal)' }}
              >
                {selectedIds.length}× als MP3 teilen / sichern
              </button>
              <button
                type="button"
                data-testid="batch-export-wav-btn"
                disabled={isBusy}
                onClick={() => {
                  setShowBatchExportMenu(false);
                  onBatchExportProjects(selectedIds, 'wav');
                }}
                className="flex-1 rounded-xl py-2 text-xs font-semibold"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
              >
                {selectedIds.length}× als WAV
              </button>
            </div>
          )}

          {confirmBatchDelete ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--accent-red)' }}>
                {selectedIds.length} Aufnahmen löschen?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMultipleProjects(selectedIds);
                    exitSelectionMode();
                  }}
                  className="rounded-xl px-3 py-1.5 text-xs font-semibold text-white"
                  style={{ backgroundColor: 'var(--accent-red)' }}
                >
                  Ja, löschen
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBatchDelete(false)}
                  className="rounded-xl px-3 py-1.5 text-xs"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  Abbrechen
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                data-testid="multi-export-btn"
                disabled={isBusy}
                onClick={() => setShowBatchExportMenu((v) => !v)}
                className="flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--clip-teal)' }}
              >
                <Share2 size={14} />
                <span>Export ({selectedIds.length})</span>
              </button>
              <button
                type="button"
                data-testid="multi-move-btn"
                disabled={isBusy}
                onClick={() => setMoveTargetIds(selectedIds)}
                className="flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
              >
                <FolderInput size={14} />
                <span>Ordner</span>
              </button>
              <button
                type="button"
                data-testid="multi-delete-btn"
                disabled={isBusy}
                onClick={() => setConfirmBatchDelete(true)}
                className="flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold"
                style={{ backgroundColor: 'rgba(240, 50, 75, 0.14)', color: 'var(--accent-red)' }}
              >
                <Trash2 size={14} />
                <span>Löschen</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Move to Folder Picker Modal */}
      {moveTargetIds && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoveTargetIds(null);
          }}
        >
          <div
            data-testid="move-folder-modal"
            className="animate-sheet-up safe-bottom w-full max-w-sm rounded-t-3xl border-t p-5 sm:rounded-3xl sm:border"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="m-0 text-base font-bold">
                In Ordner verschieben ({moveTargetIds.length})
              </h2>
              <button
                type="button"
                onClick={() => setMoveTargetIds(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  onMoveProjectsToFolder(moveTargetIds, null);
                  setMoveTargetIds(null);
                  if (selectionMode) exitSelectionMode();
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
              >
                <FolderIcon size={15} />
                <span>Ohne Ordner</span>
              </button>

              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  data-testid={`move-to-folder-${f.id}`}
                  onClick={() => {
                    onMoveProjectsToFolder(moveTargetIds, f.id);
                    setMoveTargetIds(null);
                    if (selectionMode) exitSelectionMode();
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
                >
                  <FolderIcon size={15} style={{ color: 'var(--clip-teal-border)' }} />
                  <span dir="auto">{f.name}</span>
                </button>
              ))}

              {folders.length === 0 && (
                <p className="m-0 py-2 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  Erstelle zuerst oben einen Ordner über „+ Ordner“.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
