import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_AUDIO_SETTINGS,
  getClipEffectiveDuration,
  type AudioClip,
  type Project,
} from '../types';
import { createId } from '../utils/format';

interface VoiceCutDB extends DBSchema {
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
}

const DB_NAME = 'voicecut-db';
const DB_VERSION = 1;
const LAST_PROJECT_KEY = 'voicecut_last_project_id';

let dbPromise: Promise<IDBPDatabase<VoiceCutDB>> | null = null;

export function resetDbConnection(): void {
  dbPromise = null;
}

export function getDB(): Promise<IDBPDatabase<VoiceCutDB>> {
  if (!dbPromise) {
    dbPromise = openDB<VoiceCutDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          const projectStore = db.createObjectStore('projects', { keyPath: 'id' });
          projectStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('clips')) {
          const clipStore = db.createObjectStore('clips', { keyPath: 'id' });
          clipStore.createIndex('by-project', 'projectId');
        }
      },
    });
  }
  return dbPromise;
}

export function createDefaultProject(name = 'Neues Voiceover'): Project {
  const now = Date.now();
  return {
    id: createId('proj'),
    name,
    createdAt: now,
    updatedAt: now,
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

export function getLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setLastProjectId(projectId: string | null): void {
  try {
    if (projectId) {
      localStorage.setItem(LAST_PROJECT_KEY, projectId);
    } else {
      localStorage.removeItem(LAST_PROJECT_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function hydrateProject(p: Project): Project {
  return {
    ...p,
    audioSettings: { ...DEFAULT_AUDIO_SETTINGS, ...p.audioSettings },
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
  const updated: Project = {
    ...project,
    audioSettings: { ...DEFAULT_AUDIO_SETTINGS, ...project.audioSettings },
    updatedAt: Date.now(),
  };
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
  // Include any orphaned clips that belong to projectId just in case
  for (const clip of clips) {
    if (!project.clipIds.includes(clip.id)) {
      ordered.push(clip);
    }
  }
  return ordered;
}

export async function saveClip(clip: AudioClip): Promise<void> {
  const db = await getDB();
  await db.put('clips', clip);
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
  const db = await getDB();
  const tx = db.transaction(['clips', 'projects'], 'readwrite');
  await tx.objectStore('clips').put(clip);
  const updatedProject: Project = {
    ...project,
    clipIds: allClips.map((c) => c.id),
    totalDuration: allClips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0),
    updatedAt: Date.now(),
  };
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
  const updatedProject: Project = {
    ...project,
    clipIds: remainingClips.map((c) => c.id),
    totalDuration: remainingClips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0),
    updatedAt: Date.now(),
  };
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
    totalDuration: newClips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0),
    audioSettings: { ...source.audioSettings },
  };

  const db = await getDB();
  const tx = db.transaction(['projects', 'clips'], 'readwrite');
  await tx.objectStore('projects').put(duplicated);
  for (const clip of newClips) {
    await tx.objectStore('clips').put(clip);
  }
  await tx.done;
  return duplicated;
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await getDB();
  const clips = await db.getAllFromIndex('clips', 'by-project', projectId);
  const tx = db.transaction(['projects', 'clips'], 'readwrite');
  await tx.objectStore('projects').delete(projectId);
  for (const clip of clips) {
    await tx.objectStore('clips').delete(clip.id);
  }
  await tx.done;
  if (getLastProjectId() === projectId) {
    setLastProjectId(null);
  }
}

export async function ensureInitialProject(): Promise<{ project: Project; clips: AudioClip[] }> {
  const projects = await listProjects();
  const lastId = getLastProjectId();

  if (projects.length > 0) {
    const target = (lastId && projects.find((p) => p.id === lastId)) || projects[0];
    setLastProjectId(target.id);
    const clips = await getProjectClips(target);
    return { project: target, clips };
  }

  const fresh = createDefaultProject('Mein erstes Voiceover');
  await saveProject(fresh);
  setLastProjectId(fresh.id);
  return { project: fresh, clips: [] };
}
