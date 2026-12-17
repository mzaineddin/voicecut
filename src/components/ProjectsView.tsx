import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Copy,
  Trash2,
  Edit3,
  Check,
  X,
  Mic,
  ChevronLeft,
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
  Search,
  Layers,
  Inbox,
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
  // null = Folder Home Startpage (default on every app open!)
  // ALL_FILTER | UNFILED_FILTER | folder.id = Inside that folder
  const [openedFolder, setOpenedFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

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
    openedFolder && openedFolder !== ALL_FILTER && openedFolder !== UNFILED_FILTER
      ? openedFolder
      : null;

  const isSearching = searchQuery.trim().length > 0;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleProjects = useMemo(() => {
    let base = projects;
    if (!isSearching && openedFolder === UNFILED_FILTER) {
      base = projects.filter((p) => !p.folderId || !folderMap.has(p.folderId));
    } else if (!isSearching && activeCreateFolderId) {
      base = projects.filter((p) => p.folderId === activeCreateFolderId);
    }
    if (isSearching) {
      return base.filter(
        (p) =>
          p.name.toLowerCase().includes(normalizedQuery) ||
          (p.script && p.script.toLowerCase().includes(normalizedQuery)),
      );
    }
    return base;
  }, [projects, openedFolder, activeCreateFolderId, folderMap, isSearching, normalizedQuery]);

  const unfiledProjects = useMemo(
    () => projects.filter((p) => !p.folderId || !folderMap.has(p.folderId)),
    [projects, folderMap],
  );

  const totalAllDuration = useMemo(
    () => projects.reduce((sum, p) => sum + (p.totalDuration || 0), 0),
    [projects],
  );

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

  const currentFolderTitle =
    openedFolder === ALL_FILTER
      ? 'Alle Aufnahmen'
      : openedFolder === UNFILED_FILTER
        ? 'Ohne Ordner'
        : activeCreateFolderId
          ? (folderMap.get(activeCreateFolderId)?.name ?? 'Ordner')
          : 'Ordner';

  const allVisibleSelected =
    visibleProjects.length > 0 && visibleProjects.every((p) => selectedIds.includes(p.id));

  const renderProjectCard = (project: Project, compact = false) => {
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
        className="rounded-2xl border p-3.5 transition-all"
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
            className="flex w-full items-center justify-between gap-2.5 text-left"
          >
            {selectionMode && (
              <span
                className="flex shrink-0 items-center"
                style={{
                  color: isSelected ? 'var(--accent-red)' : 'var(--text-muted)',
                }}
              >
                {isSelected ? <CheckSquare size={20} /> : <Square size={20} />}
              </span>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span dir="auto" className="truncate text-[15px] font-semibold">
                  {project.name}
                </span>
                {folder && (openedFolder === null || openedFolder === ALL_FILTER) && (
                  <span
                    className="flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: 'rgba(31, 122, 112, 0.16)',
                      color: 'var(--clip-teal-border)',
                    }}
                  >
                    <FolderIcon size={9} />
                    <span className="max-w-[76px] truncate">{folder.name}</span>
                  </span>
                )}
              </div>
              <div
                className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs tabular-nums"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span className="flex items-center gap-1 font-medium">
                  <Clock size={11} /> {formatTimeShort(project.totalDuration)}
                </span>
                <span>
                  {project.clipIds.length}{' '}
                  {project.clipIds.length === 1 ? 'Clip' : 'Clips'}
                </span>
                {starCount > 0 && (
                  <span
                    className="flex items-center gap-0.5 font-semibold"
                    style={{ color: '#f5b82e' }}
                  >
                    <Star size={11} fill="#f5b82e" color="#f5b82e" /> {starCount}
                  </span>
                )}
                <span className="opacity-75">{formatDateGerman(project.createdAt)}</span>
              </div>
            </div>

            {!selectionMode && (
              <ChevronRight size={17} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
            )}
          </button>
        )}

        {/* Per-card Action Strip */}
        {!compact && !isEditing && !selectionMode && (
          <div
            className="mt-2.5 flex items-center justify-end gap-1.5 border-t pt-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {isConfirmingDelete ? (
              <>
                <span className="mr-auto text-xs font-medium" style={{ color: 'var(--accent-red)' }}>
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
                  className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <FolderInput size={12} /> Ordner
                </button>
                <button
                  type="button"
                  onClick={() => startRename(project)}
                  className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Edit3 size={12} /> Name
                </button>
                <button
                  type="button"
                  onClick={() => onDuplicateProject(project.id)}
                  className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Copy size={12} /> Kopie
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(project.id)}
                  aria-label="Projekt löschen"
                  className="flex h-7 w-7 items-center justify-center rounded-lg"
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
  };

  return (
    <div
      data-testid="projects-menu-view"
      className="safe-top safe-bottom mx-auto flex h-full w-full max-w-lg flex-col px-4"
    >
      {/* Hidden Multi-File Separate Import Input */}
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

      {/* Top Header */}
      <header className="flex items-center justify-between gap-2 py-3">
        {openedFolder !== null ? (
          <button
            type="button"
            data-testid="back-to-folders-btn"
            onClick={() => {
              setOpenedFolder(null);
              exitSelectionMode();
              setEditingFolderId(null);
            }}
            className="flex min-w-0 items-center gap-1 rounded-xl py-1 pr-2 text-left"
          >
            <ChevronLeft size={22} style={{ color: 'var(--text-secondary)' }} />
            <div className="min-w-0">
              <div dir="auto" className="truncate text-lg font-bold tracking-tight">
                {currentFolderTitle}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {visibleProjects.length} {visibleProjects.length === 1 ? 'Aufnahme' : 'Aufnahmen'}
              </div>
            </div>
          </button>
        ) : (
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
              style={{ backgroundColor: 'var(--accent-red)' }}
            >
              <Mic size={19} />
            </div>
            <div className="min-w-0">
              <h1 className="m-0 text-xl font-bold tracking-tight">VoiceCut</h1>
              <p className="m-0 truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                Ordner · {projects.length} {projects.length === 1 ? 'Aufnahme' : 'Aufnahmen'}
              </p>
            </div>
          </div>
        )}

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

          {(openedFolder !== null || isSearching) && visibleProjects.length > 0 && (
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
              <span>{selectionMode ? 'Fertig' : 'Auswahl'}</span>
            </button>
          )}

          <button
            type="button"
            data-testid="new-project-btn"
            disabled={isBusy}
            onClick={() => onCreateProject(activeCreateFolderId)}
            className="flex h-9 items-center gap-1 rounded-full px-3.5 text-xs font-semibold text-white shadow-sm transition-transform active:scale-95 disabled:opacity-40"
            style={{ backgroundColor: 'var(--accent-red)' }}
          >
            <Plus size={16} />
            <span>Neu</span>
          </button>
        </div>
      </header>

      {/* Search Bar */}
      <div className="relative mb-3">
        <Search
          size={15}
          className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2"
          style={{ color: 'var(--text-muted)' }}
        />
        <input
          type="text"
          dir="auto"
          data-testid="projects-search-input"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Aufnahmen durchsuchen …"
          className="h-10 w-full rounded-2xl border pr-9 pl-9 text-sm outline-none transition-colors"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Suche leeren"
            className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full"
            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Busy Progress Banner (Batch Import or Batch Export) */}
      {busyMessage && (
        <div
          role="status"
          className="mb-3 flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium"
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

      {/* MAIN CONTENT: Folder Home Grid OR Inside a Folder / Search */}
      <div className="flex-1 overflow-y-auto pb-6">
        {openedFolder === null && !isSearching ? (
          <div className="space-y-5">
            {/* Folder Grid Section */}
            <section aria-label="Ordner">
              <div className="mb-2 flex items-center justify-between px-0.5">
                <h2
                  className="m-0 text-xs font-semibold tracking-wider uppercase"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Meine Ordner
                </h2>
                <button
                  type="button"
                  data-testid="add-folder-btn"
                  onClick={() => setShowNewFolderInput((v) => !v)}
                  className="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--clip-teal-border)',
                  }}
                >
                  <FolderPlus size={13} />
                  <span>Neuer Ordner</span>
                </button>
              </div>

              {/* Inline Create Folder Bar */}
              {showNewFolderInput && (
                <div className="mb-3 flex items-center gap-1.5">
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
                    placeholder="Ordnername (z. B. Favoriten, TikTok …)"
                    autoFocus
                    className="h-10 flex-1 rounded-xl border px-3 text-sm outline-none"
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
                    className="flex h-10 items-center justify-center rounded-xl px-3.5 text-xs font-semibold text-white"
                    style={{ backgroundColor: 'var(--clip-teal)' }}
                  >
                    Anlegen
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewFolderInput(false)}
                    className="flex h-10 w-10 items-center justify-center rounded-xl"
                    style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                  >
                    <X size={15} />
                  </button>
                </div>
              )}

              {/* 2-Column iOS-Style Folder Cards */}
              <div className="grid grid-cols-2 gap-2.5">
                {/* Alle Aufnahmen */}
                <button
                  type="button"
                  data-testid="folder-tab-all"
                  onClick={() => setOpenedFolder(ALL_FILTER)}
                  className="flex flex-col justify-between rounded-2xl border p-3.5 text-left transition-transform active:scale-[0.98]"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: 'rgba(240, 50, 75, 0.14)',
                        color: 'var(--accent-red)',
                      }}
                    >
                      <Layers size={18} />
                    </span>
                    <span className="text-lg font-bold tabular-nums">{projects.length}</span>
                  </div>
                  <div className="mt-3">
                    <div className="truncate text-sm font-semibold">Alle Aufnahmen</div>
                    <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      Gesamt {formatTimeShort(totalAllDuration)}
                    </div>
                  </div>
                </button>

                {/* Ohne Ordner */}
                <button
                  type="button"
                  data-testid="folder-tab-unfiled"
                  onClick={() => setOpenedFolder(UNFILED_FILTER)}
                  className="flex flex-col justify-between rounded-2xl border p-3.5 text-left transition-transform active:scale-[0.98]"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <Inbox size={18} />
                    </span>
                    <span className="text-lg font-bold tabular-nums">{unfiledProjects.length}</span>
                  </div>
                  <div className="mt-3">
                    <div className="truncate text-sm font-semibold">Ohne Ordner</div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Unsortiert
                    </div>
                  </div>
                </button>

                {/* User Custom Folders */}
                {folders.map((folder) => {
                  const inFolder = projects.filter((p) => p.folderId === folder.id);
                  const folderDur = inFolder.reduce((s, p) => s + (p.totalDuration || 0), 0);
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      data-testid={`folder-tab-${folder.id}`}
                      onClick={() => setOpenedFolder(folder.id)}
                      className="flex flex-col justify-between rounded-2xl border p-3.5 text-left transition-transform active:scale-[0.98]"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className="flex h-9 w-9 items-center justify-center rounded-xl"
                          style={{
                            backgroundColor: 'rgba(31, 122, 112, 0.18)',
                            color: 'var(--clip-teal-border)',
                          }}
                        >
                          <FolderIcon size={18} />
                        </span>
                        <span className="text-lg font-bold tabular-nums">{inFolder.length}</span>
                      </div>
                      <div className="mt-3">
                        <div dir="auto" className="truncate text-sm font-semibold">
                          {folder.name}
                        </div>
                        <div
                          className="mt-0.5 text-[11px] tabular-nums"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {inFolder.length > 0 ? formatTimeShort(folderDur) : 'Leer'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Recent Recordings Quick Access */}
            {projects.length > 0 && (
              <section aria-label="Zuletzt bearbeitet">
                <div className="mb-2 flex items-center justify-between px-0.5">
                  <h2
                    className="m-0 text-xs font-semibold tracking-wider uppercase"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Zuletzt bearbeitet
                  </h2>
                  <button
                    type="button"
                    onClick={() => setOpenedFolder(ALL_FILTER)}
                    className="text-xs font-semibold"
                    style={{ color: 'var(--clip-teal-border)' }}
                  >
                    Alle zeigen
                  </button>
                </div>
                <div className="space-y-2">
                  {projects.slice(0, 4).map((p) => renderProjectCard(p, true))}
                </div>
              </section>
            )}
          </div>
        ) : (
          /* Inside a Folder OR Active Search */
          <div className="space-y-2.5">
            {/* Custom Folder Rename / Remove Strip */}
            {activeCreateFolderId && folderMap.has(activeCreateFolderId) && !isSearching && (
              <div
                className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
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
                      className="h-8 flex-1 rounded-lg border px-2.5 text-xs outline-none"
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
                      className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white"
                      style={{ backgroundColor: 'var(--clip-teal)' }}
                    >
                      OK
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Ordner verwalten
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderId(activeCreateFolderId);
                          setDraftFolderName(folderMap.get(activeCreateFolderId)!.name);
                        }}
                        className="rounded-lg px-2.5 py-1 text-[11px] font-medium"
                        style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                      >
                        Umbenennen
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteFolder(activeCreateFolderId);
                          setOpenedFolder(null);
                        }}
                        className="rounded-lg px-2.5 py-1 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'rgba(240, 50, 75, 0.12)',
                          color: 'var(--accent-red)',
                        }}
                      >
                        Entfernen
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Selection Header Bar */}
            {selectionMode && visibleProjects.length > 0 && (
              <div
                className="flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <span className="font-semibold">{selectedIds.length} ausgewählt</span>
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

            {visibleProjects.length === 0 ? (
              <div
                className="mt-8 rounded-3xl border border-dashed p-8 text-center"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <p className="m-0 text-sm font-medium">
                  {isSearching
                    ? 'Keine passende Aufnahme gefunden.'
                    : 'In diesem Ordner sind noch keine Aufnahmen.'}
                </p>
                <p className="m-0 mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Tippe oben auf „Neu“ oder „Import“, um Aufnahmen direkt hier hinzuzufügen.
                </p>
              </div>
            ) : (
              visibleProjects.map((project) => renderProjectCard(project, false))
            )}
          </div>
        )}
      </div>

      {/* Multi-Select Bottom Action Bar */}
      {selectionMode && selectedIds.length > 0 && (
        <div
          data-testid="multi-action-bar"
          className="mb-2 space-y-2 rounded-2xl border p-2.5 shadow-lg"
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
                {selectedIds.length}× MP3 teilen / sichern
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
                {selectedIds.length}× WAV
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
                <Inbox size={15} />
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
                  Erstelle zuerst auf der Ordner-Startseite einen neuen Ordner.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
