import type { AudioHistory, Snapshot } from '../history';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_AUDIO_SETTINGS,
  getClipTimelineSpan,
  normalizeVoicePreset,
  type AudioClip,
  type BackgroundMusic,
  type Folder,
  type Project,
} from '../types';
import { createId } from '../utils/format';

interface VoiceCutDB extends DBSchema {
  history: { key: string; value: StoredHistory };
  folders: {
    key: string;
    value: Folder;
  };
  projects: {
    key: string;
    value: Project;
    indexes: { 'by-updated': number };
  };
  clips: {
    key: string;
    value: AudioClip;
    indexes: { 'by-project': string };
  };
  music: {
    key: string; // projectId (1 music track per project)
    value: BackgroundMusic;
  };
}

const DB_NAME = 'voicecut-db';
const DB_VERSION = 4;
const LAST_PROJECT_KEY = 'voicecut_last_project_id';

let dbPromise: Promise<IDBPDatabase<VoiceCutDB>> | null = null;

export function resetDbConnection(): void {
  dbPromise = null;
}

export function getDB(): Promise<IDBPDatabase<VoiceCutDB>> {
  if (!dbPromise) {
    dbPromise = openDB<VoiceCutDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('history')) db.createObjectStore('history');
        if (!db.objectStoreNames.contains('folders')) {
          db.createObjectStore('folders', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('projects')) {
          const projectStore = db.createObjectStore('projects', { keyPath: 'id' });
          projectStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('clips')) {
          const clipStore = db.createObjectStore('clips', { keyPath: 'id' });
          clipStore.createIndex('by-project', 'projectId');
        }
        if (!db.objectStoreNames.contains('music')) {
          db.createObjectStore('music', { keyPath: 'projectId' });
        }
      },
    });
  }
  return dbPromise;
}

export function createDefaultProject(
  name = 'Neues Voiceover',
  folderId: string | null = null,
): Project {
  const now = Date.now();
  return {
    id: createId('proj'),
    name,
    createdAt: now,
    updatedAt: now,
    folderId,
    bookmarks: [],
    clipIds: [],
    totalDuration: 0,
    script: '',
    targetDuration: 30,
    teleprompterVisible: true,
    teleprompterFontSize: 18,
    teleprompterAutoScroll: false,
    teleprompterSpeed: 28,
    audioSettings: { ...DEFAULT_AUDIO_SETTINGS },
  };
}

export async function listFolders(): Promise<Folder[]> {
  const db = await getDB();
  const all = await db.getAll('folders');
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function createFolder(name: string): Promise<Folder> {
  const db = await getDB();
  const folder: Folder = {
    id: createId('fld'),
    name: name.trim() || 'Neuer Ordner',
    createdAt: Date.now(),
  };
  await db.put('folders', folder);
  return folder;
}

export async function renameFolder(folderId: string, newName: string): Promise<Folder | null> {
  const db = await getDB();
  const existing = await db.get('folders', folderId);
  if (!existing) return null;
  const updated: Folder = { ...existing, name: newName.trim() || existing.name };
  await db.put('folders', updated);
  return updated;
}

export async function deleteFolder(folderId: string): Promise<void> {
  const db = await getDB();
  const allProjects = await db.getAll('projects');
  const tx = db.transaction(['folders', 'projects'], 'readwrite');
  await tx.objectStore('folders').delete(folderId);
  for (const p of allProjects) {
    if (p.folderId === folderId) {
      await tx.objectStore('projects').put({ ...p, folderId: null, updatedAt: Date.now() });
    }
  }
  await tx.done;
}

export async function moveProjectsToFolder(
  projectIds: string[],
  folderId: string | null,
): Promise<void> {
  if (projectIds.length === 0) return;
  const db = await getDB();
  const tx = db.transaction('projects', 'readwrite');
  for (const id of projectIds) {
    const p = await tx.store.get(id);
    if (p) {
      await tx.store.put({ ...p, folderId, updatedAt: Date.now() });
    }
  }
  await tx.done;
}

export async function deleteMultipleProjects(projectIds: string[]): Promise<void> {
  for (const id of projectIds) {
    await deleteProject(id);
  }
}

export async function saveProjectWithClips(
  project: Project,
  clips: AudioClip[],
): Promise<Project> {
  const db = await getDB();
  const tx = db.transaction(['projects', 'clips'], 'readwrite');
  for (const clip of clips) {
    await tx.objectStore('clips').put(clip);
  }
  const updatedProject: Project = hydrateProject({
    ...project,
    clipIds: clips.map((c) => c.id),
    totalDuration: clips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0),
    updatedAt: Date.now(),
  });
  await tx.objectStore('projects').put(updatedProject);
  await tx.done;
  return updatedProject;
}

const SESSION_PROJECT_KEY = 'voicecut_session_project_id';

export function getLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function getSessionProjectId(): string | null {
  try {
    return sessionStorage.getItem(SESSION_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setLastProjectId(projectId: string | null): void {
  try {
    if (projectId) {
      localStorage.setItem(LAST_PROJECT_KEY, projectId);
      sessionStorage.setItem(SESSION_PROJECT_KEY, projectId);
    } else {
      localStorage.removeItem(LAST_PROJECT_KEY);
      sessionStorage.removeItem(SESSION_PROJECT_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function hydrateProject(p: Project): Project {
  const mergedSettings = {
    ...DEFAULT_AUDIO_SETTINGS,
    ...p.audioSettings,
  };
  mergedSettings.voicePreset = normalizeVoicePreset(mergedSettings.voicePreset);
  return {
    ...p,
    audioSettings: mergedSettings,
  };
}

export async function listProjects(): Promise<Project[]> {
  const db = await getDB();
  const all = await db.getAll('projects');
  return all.map(hydrateProject).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(projectId: string): Promise<Project | undefined> {
  const db = await getDB();
  const p = await db.get('projects', projectId);
  return p ? hydrateProject(p) : undefined;
}

export async function saveProject(project: Project): Promise<Project> {
  const db = await getDB();
  const updated: Project = hydrateProject({
    ...project,
    updatedAt: Date.now(),
  });
  await db.put('projects', updated);
  return updated;
}

export async function getProjectClips(project: Project): Promise<AudioClip[]> {
  const db = await getDB();
  const clips = await db.getAllFromIndex('clips', 'by-project', project.id);
  const byId = new Map(clips.map((c) => [c.id, c]));
  const ordered: AudioClip[] = [];
  for (const id of project.clipIds) {
    const clip = byId.get(id);
    if (clip) ordered.push(clip);
  }
  const known = new Set(project.clipIds);
  for (const clip of clips) {
    if (!known.has(clip.id)) {
      ordered.push(clip);
    }
  }
  return ordered;
}

export async function saveClip(clip: AudioClip): Promise<void> {
  const db = await getDB();
  await db.put('clips', clip);
}

export async function saveMultipleClipsAndProject(
  project: Project,
  clipsToSave: AudioClip[],
  allClips: AudioClip[],
): Promise<Project> {
  const db = await getDB();
  const tx = db.transaction(['clips', 'projects'], 'readwrite');
  for (const clip of clipsToSave) {
    await tx.objectStore('clips').put(clip);
  }
  const updatedProject: Project = hydrateProject({
    ...project,
    clipIds: allClips.map((c) => c.id),
    totalDuration: allClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0),
    updatedAt: Date.now(),
  });
  await tx.objectStore('projects').put(updatedProject);
  await tx.done;
  return updatedProject;
}

export async function deleteClipById(clipId: string): Promise<void> {
  const db = await getDB();
  await db.delete('clips', clipId);
}

export async function saveClipAndUpdateProject(
  project: Project,
  clip: AudioClip,
  allClips: AudioClip[],
): Promise<Project> {
  return saveMultipleClipsAndProject(project, [clip], allClips);
}

export async function replaceClipAndUpdateProject(
  project: Project,
  oldClipId: string,
  newClip: AudioClip,
  allClips: AudioClip[],
): Promise<Project> {
  const db = await getDB();
  const tx = db.transaction(['clips', 'projects'], 'readwrite');
  await tx.objectStore('clips').delete(oldClipId);
  await tx.objectStore('clips').put(newClip);
  const updatedProject: Project = hydrateProject({
    ...project,
    clipIds: allClips.map((c) => c.id),
    totalDuration: allClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0),
    updatedAt: Date.now(),
  });
  await tx.objectStore('projects').put(updatedProject);
  await tx.done;
  return updatedProject;
}

export async function removeClipAndUpdateProject(
  project: Project,
  clipIdToRemove: string,
  remainingClips: AudioClip[],
): Promise<Project> {
  const db = await getDB();
  const tx = db.transaction(['clips', 'projects'], 'readwrite');
  await tx.objectStore('clips').delete(clipIdToRemove);
  const updatedProject: Project = hydrateProject({
    ...project,
    clipIds: remainingClips.map((c) => c.id),
    totalDuration: remainingClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0),
    updatedAt: Date.now(),
  });
  await tx.objectStore('projects').put(updatedProject);
  await tx.done;
  return updatedProject;
}

// Background Music Store (1 track per project)
export async function getProjectMusic(projectId: string): Promise<BackgroundMusic | null> {
  const db = await getDB();
  const track = await db.get('music', projectId);
  return track ?? null;
}

export async function saveProjectMusic(track: BackgroundMusic): Promise<void> {
  const db = await getDB();
  await db.put('music', track);
}

export async function deleteProjectMusic(projectId: string): Promise<void> {
  const db = await getDB();
  await db.delete('music', projectId);
}

export async function clearAllProjectAudio(project: Project): Promise<Project> {
  const db = await getDB();
  const clips = await db.getAllFromIndex('clips', 'by-project', project.id);
  const tx = db.transaction(['projects', 'clips', 'music'], 'readwrite');
  for (const clip of clips) {
    await tx.objectStore('clips').delete(clip.id);
  }
  await tx.objectStore('music').delete(project.id);
  const updatedProject: Project = hydrateProject({
    ...project,
    clipIds: [],
    totalDuration: 0,
    updatedAt: Date.now(),
  });
  await tx.objectStore('projects').put(updatedProject);
  await tx.done;
  return updatedProject;
}

export async function renameProject(projectId: string, newName: string): Promise<Project | null> {
  const project = await getProject(projectId);
  if (!project) return null;
  const trimmed = newName.trim() || 'Unbenanntes Voiceover';
  return saveProject({ ...project, name: trimmed });
}

export async function duplicateProject(projectId: string): Promise<Project | null> {
  const source = await getProject(projectId);
  if (!source) return null;
  const sourceClips = await getProjectClips(source);
  const sourceMusic = await getProjectMusic(projectId);

  const now = Date.now();
  const newProjectId = createId('proj');
  const newClips: AudioClip[] = sourceClips.map((clip) => ({
    ...clip,
    id: createId('clip'),
    projectId: newProjectId,
    blob:
      clip.blob && typeof clip.blob.slice === 'function'
        ? clip.blob.slice(0, clip.blob.size, clip.blob.type)
        : clip.blob,
    peaks: [...clip.peaks],
  }));

  const duplicated: Project = {
    ...source,
    id: newProjectId,
    name: `${source.name} (Kopie)`,
    createdAt: now,
    updatedAt: now,
    clipIds: newClips.map((c) => c.id),
    totalDuration: newClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0),
    audioSettings: { ...source.audioSettings },
  };

  const db = await getDB();
  const tx = db.transaction(['projects', 'clips', 'music'], 'readwrite');
  await tx.objectStore('projects').put(duplicated);
  for (const clip of newClips) {
    await tx.objectStore('clips').put(clip);
  }
  if (sourceMusic) {
    await tx.objectStore('music').put({
      ...sourceMusic,
      id: createId('mus'),
      projectId: newProjectId,
      blob:
        sourceMusic.blob && typeof sourceMusic.blob.slice === 'function'
          ? sourceMusic.blob.slice(0, sourceMusic.blob.size, sourceMusic.blob.type)
          : sourceMusic.blob,
      peaks: [...sourceMusic.peaks],
    });
  }
  await tx.done;
  return duplicated;
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await getDB();
  const clips = await db.getAllFromIndex('clips', 'by-project', projectId);
  const tx = db.transaction(['projects', 'clips', 'music', 'history'], 'readwrite');
  await tx.objectStore('history').delete(projectId);
  await tx.objectStore('projects').delete(projectId);
  for (const clip of clips) {
    await tx.objectStore('clips').delete(clip.id);
  }
  await tx.objectStore('music').delete(projectId);
  await tx.done;
  if (getLastProjectId() === projectId) {
    setLastProjectId(null);
  }
}

export async function ensureInitialProject(options?: {
  startFreshOnNewSession?: boolean;
}): Promise<{
  project: Project;
  clips: AudioClip[];
  music: BackgroundMusic | null;
}> {
  const startFresh = options?.startFreshOnNewSession ?? true;
  const projects = await listProjects();
  const sessionId = getSessionProjectId();
  const lastId = getLastProjectId();

  if (projects.length > 0) {
    // 1. Same browser session (e.g. page reload / Safari tab refresh) -> restore active project!
    if (sessionId) {
      const sameSession = projects.find((p) => p.id === sessionId);
      if (sameSession) {
        setLastProjectId(sameSession.id);
        const [clips, music] = await Promise.all([
          getProjectClips(sameSession),
          getProjectMusic(sameSession.id),
        ]);
        return { project: sameSession, clips, music };
      }
    }

    // 2. Fresh app open (new session) with "Neu starten beim Öffnen" enabled:
    //    Keep all recorded projects safely saved in IndexedDB and open a clean empty workspace!
    if (startFresh) {
      for (const candidate of projects) {
        if (candidate.clipIds.length === 0 && !candidate.script.trim()) {
          const music = await getProjectMusic(candidate.id);
          if (!music) {
            setLastProjectId(candidate.id);
            return { project: candidate, clips: [], music: null };
          }
        }
      }
      const fresh = createDefaultProject(`Voiceover ${projects.length + 1}`);
      const savedFresh = await saveProject(fresh);
      setLastProjectId(savedFresh.id);
      return { project: savedFresh, clips: [], music: null };
    }

    // 3. Reopen last project (when user disabled "Neu starten beim Öffnen" in Settings)
    const target = (lastId && projects.find((p) => p.id === lastId)) || projects[0];
    setLastProjectId(target.id);
    const [clips, music] = await Promise.all([
      getProjectClips(target),
      getProjectMusic(target.id),
    ]);
    return { project: target, clips, music };
  }

  const fresh = createDefaultProject('Mein erstes Voiceover');
  await saveProject(fresh);
  setLastProjectId(fresh.id);
  return { project: fresh, clips: [], music: null };
}

type Media = Pick<AudioClip, 'blob' | 'peaks'>;
type StoredClip = Omit<AudioClip, keyof Media>;
type StoredMusic = Omit<BackgroundMusic, keyof Media>;
type StoredSnapshot = Omit<Snapshot, 'clips' | 'music'> & {
  clips: StoredClip[];
  music: StoredMusic | null;
};
interface StoredHistory {
  past: StoredSnapshot[];
  future: StoredSnapshot[];
  removed: Map<string, Media>;
}

// Active sources already live in the clips/music stores. Store only metadata
// for them, plus one source per removed ID while the edit can still be undone.
function packHistory({ clips, music, history }: EditorData): StoredHistory {
  const active = new Set(clips.map(c => c.id));
  if (music) active.add(music.id);
  const removed = new Map<string, Media>();
  function metadataFor<T extends AudioClip | BackgroundMusic>() {
    const versions = new Map<T, Omit<T, keyof Media>>();
    return (item: T) => {
      const cached = versions.get(item);
      if (cached) return cached;
      const { blob, peaks, ...metadata } = item;
      if (!active.has(item.id)) removed.set(item.id, { blob, peaks });
      versions.set(item, metadata);
      return metadata;
    };
  }
  const packClip = metadataFor<AudioClip>();
  const packMusic = metadataFor<BackgroundMusic>();
  const store = (s: Snapshot): StoredSnapshot => ({
    ...s, clips: s.clips.map(packClip), music: s.music && packMusic(s.music),
  });
  return { past: history.past.map(store), future: history.future.map(store), removed };
}

export async function loadHistory(id: string, clips: AudioClip[], music: BackgroundMusic | null): Promise<AudioHistory> {
  const db = await getDB();
  const saved = await db.get('history', id);
  const empty = { past: [], future: [] };
  if (!saved) return empty;
  const sources = saved.removed;
  for (const { id, blob, peaks } of clips) sources.set(id, { blob, peaks });
  if (music) sources.set(music.id, { blob: music.blob, peaks: music.peaks });
  function restoreMedia<T extends StoredClip | StoredMusic>() {
    const versions = new Map<T, T & Media>();
    return (item: T) => {
      const cached = versions.get(item);
      if (cached) return cached;
      const restored = { ...item, ...sources.get(item.id)! };
      versions.set(item, restored);
      return restored;
    };
  }
  const restoreClip = restoreMedia<StoredClip>();
  const restoreMusic = restoreMedia<StoredMusic>();
  const restore = (s: StoredSnapshot): Snapshot => ({
    ...s,
    clips: s.clips.map(restoreClip),
    music: s.music && restoreMusic(s.music),
  });
  // Missing local media should never make the active project inaccessible.
  if ([...saved.past, ...saved.future].some(s =>
    s.clips.some(c => !sources.has(c.id)) || (s.music && !sources.has(s.music.id)))) return empty;
  return { past: saved.past.map(restore), future: saved.future.map(restore) };
}

export interface EditorData {
  project: Project;
  clips: AudioClip[];
  music: BackgroundMusic | null;
  history: AudioHistory;
}

// One transaction keeps the timeline, removed audio and both history stacks in sync.
export async function saveEdit(previous: EditorData, next: EditorData): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['projects', 'clips', 'music', 'history'], 'readwrite');
  const pending: Promise<unknown>[] = [tx.done, tx.objectStore('projects').put(next.project)];
  if (previous.clips !== next.clips) {
    const old = new Map(previous.clips.map(c => [c.id, c]));
    const store = tx.objectStore('clips');
    for (const c of next.clips) {
      if (old.get(c.id) !== c) pending.push(store.put(c));
      old.delete(c.id);
    }
    for (const id of old.keys()) pending.push(store.delete(id));
  }
  if (previous.music !== next.music) {
    const store = tx.objectStore('music');
    pending.push(next.music ? store.put(next.music) : store.delete(next.project.id));
  }
  if (previous.history !== next.history) {
    pending.push(tx.objectStore('history').put(packHistory(next), next.project.id));
  }
  await Promise.all(pending);
}
