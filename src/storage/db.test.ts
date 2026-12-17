import { describe, it, expect, beforeEach } from 'vitest';
import {
  createDefaultProject,
  createFolder,
  deleteFolder,
  deleteProject,
  duplicateProject,
  ensureInitialProject,
  getProject,
  getProjectClips,
  listFolders,
  listProjects,
  moveProjectsToFolder,
  removeClipAndUpdateProject,
  renameFolder,
  renameProject,
  resetDbConnection,
  saveClipAndUpdateProject,
  saveProject,
  saveProjectWithClips,
} from './db';
import type { AudioClip } from '../types';

function makeDummyClip(id: string, projectId: string, duration = 2.0): AudioClip {
  return {
    id,
    projectId,
    blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }),
    mimeType: 'audio/webm',
    duration,
    trimStart: 0,
    trimEnd: duration,
    peaks: [0.2, 0.6, 0.8, 0.4],
    createdAt: Date.now(),
  };
}

describe('VoiceCut IndexedDB Storage', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    const existing = await listProjects();
    for (const p of existing) {
      await deleteProject(p.id);
    }
  });

  it('supports full record -> undo -> re-record -> reload restore lifecycle', async () => {
    const initial = await ensureInitialProject();
    let project = initial.project;
    let clips: AudioClip[] = [];

    // 1. Record clip 1
    const c1 = makeDummyClip('clip_1', project.id, 1.5);
    clips = [c1];
    project = await saveClipAndUpdateProject(project, c1, clips);

    // 2. Record clip 2
    const c2 = makeDummyClip('clip_2', project.id, 2.0);
    clips = [c1, c2];
    project = await saveClipAndUpdateProject(project, c2, clips);

    // 3. Record clip 3 (mistake)
    const c3Bad = makeDummyClip('clip_3_bad', project.id, 1.0);
    clips = [c1, c2, c3Bad];
    project = await saveClipAndUpdateProject(project, c3Bad, clips);
    expect(project.clipIds).toEqual(['clip_1', 'clip_2', 'clip_3_bad']);

    // 4. Undo only clip 3
    clips = [c1, c2];
    project = await removeClipAndUpdateProject(project, c3Bad.id, clips);
    expect(project.clipIds).toEqual(['clip_1', 'clip_2']);
    expect(project.totalDuration).toBeCloseTo(3.5, 3);

    // 5. Re-record clip 3
    const c3Good = makeDummyClip('clip_3_good', project.id, 1.8);
    clips = [c1, c2, c3Good];
    project = await saveClipAndUpdateProject(project, c3Good, clips);

    // 6. Simulate page reload by resetting DB handle and re-opening initial project
    resetDbConnection();
    const restored = await ensureInitialProject();
    expect(restored.project.id).toBe(project.id);
    expect(restored.clips.map((c) => c.id)).toEqual(['clip_1', 'clip_2', 'clip_3_good']);
    expect(restored.project.totalDuration).toBeCloseTo(5.3, 3);
  });

  it('supports project rename, duplicate (with deep-copied clips), and delete', async () => {
    const proj = createDefaultProject('TikTok Hook');
    await saveProject(proj);

    const c1 = makeDummyClip('c_a', proj.id, 2.2);
    const updated = await saveClipAndUpdateProject(proj, c1, [c1]);

    const renamed = await renameProject(updated.id, 'Reel Produkt-Test');
    expect(renamed?.name).toBe('Reel Produkt-Test');

    const copy = await duplicateProject(updated.id);
    expect(copy).not.toBeNull();
    expect(copy!.name).toBe('Reel Produkt-Test (Kopie)');
    expect(copy!.id).not.toBe(updated.id);

    const copyClips = await getProjectClips(copy!);
    expect(copyClips).toHaveLength(1);
    expect(copyClips[0].id).not.toBe(c1.id);
    expect(copyClips[0].duration).toBe(2.2);

    await deleteProject(updated.id);
    expect(await getProject(updated.id)).toBeUndefined();

    // Duplicated project & its clip still exist independently
    const remaining = await listProjects();
    expect(remaining.map((p) => p.id)).toEqual([copy!.id]);
    expect((await getProjectClips(copy!)).length).toBe(1);
  });

  it('starts a fresh empty project on new app session while preserving all previous recordings', async () => {
    const first = await ensureInitialProject({ startFreshOnNewSession: true });
    const c1 = makeDummyClip('clip_old', first.project.id, 3.0);
    await saveClipAndUpdateProject(first.project, c1, [c1]);

    // Simulate closing & reopening the app fresh (sessionStorage cleared!)
    sessionStorage.clear();
    resetDbConnection();
    const reopened = await ensureInitialProject({ startFreshOnNewSession: true });

    // Opens a fresh empty workspace
    expect(reopened.project.id).not.toBe(first.project.id);
    expect(reopened.clips).toHaveLength(0);

    // Previous recording is still 100% saved in IndexedDB!
    const all = await listProjects();
    expect(all.length).toBe(2);
    const oldSaved = all.find((p) => p.id === first.project.id);
    expect(oldSaved).toBeDefined();
    expect((await getProjectClips(oldSaved!)).map((c) => c.id)).toEqual(['clip_old']);

    // Reopening fresh again without recording reuses the empty project (zero duplicate spam!)
    sessionStorage.clear();
    const reopenedAgain = await ensureInitialProject({ startFreshOnNewSession: true });
    expect(reopenedAgain.project.id).toBe(reopened.project.id);
    expect((await listProjects()).length).toBe(2);
  });

  it('supports folders (create, rename, move projects, delete without losing recordings) and saveProjectWithClips', async () => {
    const fld = await createFolder('Favoriten');
    expect((await listFolders()).map((f) => f.name)).toContain('Favoriten');

    await renameFolder(fld.id, 'Highlights');
    expect((await listFolders()).find((f) => f.id === fld.id)?.name).toBe('Highlights');

    const p1 = createDefaultProject('Aufnahme 1');
    const c1 = makeDummyClip('c_part', p1.id, 4.5);
    await saveProjectWithClips(p1, [c1]);

    await moveProjectsToFolder([p1.id], fld.id);
    expect((await getProject(p1.id))?.folderId).toBe(fld.id);

    // Deleting folder keeps the recording safely under unfiled (folderId = null)
    await deleteFolder(fld.id);
    expect((await listFolders()).find((f) => f.id === fld.id)).toBeUndefined();
    expect((await getProject(p1.id))?.folderId).toBeNull();
    expect((await getProjectClips((await getProject(p1.id))!)).length).toBe(1);
  });
});
