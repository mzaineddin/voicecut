import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Settings,
  RotateCcw,
  Mic,
  Square,
  Play,
  Download,
  FileText,
  AlertTriangle,
  X,
  Sparkles,
  Loader2,
} from 'lucide-react';
import {
  getClipEffectiveDuration,
  VOICE_PRESET_INFO,
  type AudioClip,
  type BrowserCapabilities,
  type Project,
  type ThemeMode,
  type VoicePreset,
} from './types';
import {
  createDefaultProject,
  deleteProject,
  duplicateProject,
  ensureInitialProject,
  getProject,
  getProjectClips,
  listProjects,
  removeClipAndUpdateProject,
  renameProject,
  saveClip,
  saveClipAndUpdateProject,
  saveProject,
  setLastProjectId,
} from './storage/db';
import { detectBrowserCapabilities } from './audio/capabilities';
import {
  decodeBlobToAudioBuffer,
  extractWaveformPeaks,
} from './audio/processor';
import {
  translateMicError,
  VoiceRecorder,
  type RecordingResult,
} from './audio/recorder';
import { TimelinePlayer } from './audio/player';
import { createId, formatTimeCentis, formatTimeShort } from './utils/format';
import { ScreenWakeLock, triggerHaptic } from './utils/device';
import { TeleprompterCard } from './components/TeleprompterCard';
import { AudioTimeline } from './components/AudioTimeline';
import { QuickSoundBar } from './components/QuickSoundBar';
import { ClipActionBar } from './components/ClipActionBar';
import { ExportSheet } from './components/ExportSheet';
import { SettingsSheet } from './components/SettingsSheet';
import { ProjectsView } from './components/ProjectsView';

const THEME_STORAGE_KEY = 'voicecut_theme';

function loadInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'dark';
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);
  const [view, setView] = useState<'recorder' | 'projects'>('recorder');
  const [isLoading, setIsLoading] = useState(true);

  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [clips, setClips] = useState<AudioClip[]>([]);

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [replacingClipId, setReplacingClipId] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [isProcessingClip, setIsProcessingClip] = useState(false);
  const [liveElapsed, setLiveElapsed] = useState(0);
  const [liveLevel, setLiveLevel] = useState(0);
  const [livePeaks, setLivePeaks] = useState<number[]>([]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isPreparingPlay, setIsPreparingPlay] = useState(false);
  const [playheadTime, setPlayheadTime] = useState(0);

  const [showExport, setShowExport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastRemovedClip, setLastRemovedClip] = useState<{
    clip: AudioClip;
    index: number;
  } | null>(null);

  const [capabilities, setCapabilities] = useState<BrowserCapabilities>({
    hasMediaDevices: true,
    hasMediaRecorder: true,
    hasWebAudio: true,
    preferredRecordMimeType: '',
    canShareFiles: false,
    supportsM4AExport: false,
    isIOS: false,
    isSafari: false,
  });

  const recorderRef = useRef<VoiceRecorder | null>(null);
  const playerRef = useRef<TimelinePlayer | null>(null);
  const wakeLockRef = useRef<ScreenWakeLock | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const pressStartMsRef = useRef<number | null>(null);
  const pressStartedRecordingRef = useRef(false);
  const lastPointerDownAtRef = useRef(0);
  const projectRef = useRef<Project | null>(null);
  const clipsRef = useRef<AudioClip[]>([]);
  const replacingClipIdRef = useRef<string | null>(null);

  projectRef.current = project;
  clipsRef.current = clips;
  replacingClipIdRef.current = replacingClipId;

  const showToast = useCallback((msg: string, durationMs = 2600, keepUndoRestore = false) => {
    setToast(msg);
    if (!keepUndoRestore) {
      setLastRemovedClip(null);
    }
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      setLastRemovedClip(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  // Apply theme to <html> and theme-color meta tag
  useEffect(() => {
    const html = document.documentElement;
    if (theme === 'light') {
      html.classList.remove('dark');
      html.classList.add('light');
    } else {
      html.classList.remove('light');
      html.classList.add('dark');
    }
    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#f3f4f6' : '#0b0c0f');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshProjectList = useCallback(async () => {
    const all = await listProjects();
    setProjects(all);
  }, []);

  // Finalize a recorded audio blob -> decode -> extract waveform -> save to IndexedDB
  const finalizeRecordingResult = useCallback(
    async (result: RecordingResult, replaceTargetId: string | null) => {
      const currentProject = projectRef.current;
      const currentClips = clipsRef.current;
      if (!currentProject) return;

      if (!result.blob || result.blob.size === 0) {
        setErrorBanner('Die Aufnahme war leer. Bitte sprich etwas länger und versuche es erneut.');
        return;
      }

      setIsProcessingClip(true);
      try {
        let duration = result.approxDuration;
        let peaks = result.livePeaks;
        let decodedBuffer: AudioBuffer | null = null;

        try {
          const ctx = await playerRef.current?.ensureContext();
          decodedBuffer = await decodeBlobToAudioBuffer(result.blob, ctx);
          if (decodedBuffer && Number.isFinite(decodedBuffer.duration) && decodedBuffer.duration > 0) {
            duration = decodedBuffer.duration;
            peaks = extractWaveformPeaks(decodedBuffer);
          }
        } catch {
          // Keep approxDuration and livePeaks if decoding fails on unusual browser blob
        }

        const newClip: AudioClip = {
          id: createId('clip'),
          projectId: currentProject.id,
          blob: result.blob,
          mimeType: result.mimeType,
          duration,
          trimStart: 0,
          trimEnd: duration,
          peaks,
          createdAt: Date.now(),
        };

        if (decodedBuffer) {
          playerRef.current?.cacheBuffer(newClip.id, decodedBuffer);
        }

        let nextClips: AudioClip[];
        if (replaceTargetId) {
          const targetIdx = currentClips.findIndex((c) => c.id === replaceTargetId);
          if (targetIdx !== -1) {
            nextClips = [...currentClips];
            nextClips[targetIdx] = newClip;
            playerRef.current?.evictBuffer(replaceTargetId);
            await removeClipAndUpdateProject(currentProject, replaceTargetId, nextClips);
          } else {
            nextClips = [...currentClips, newClip];
          }
          setReplacingClipId(null);
          setSelectedClipId(newClip.id);
        } else {
          nextClips = [...currentClips, newClip];
          setSelectedClipId(null);
        }

        const savedProject = await saveClipAndUpdateProject(currentProject, newClip, nextClips);
        setClips(nextClips);
        setProject(savedProject);

        const nextTotal = nextClips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
        setPlayheadTime(nextTotal);
        void refreshProjectList();

        if (replaceTargetId) {
          showToast('Abschnitt ersetzt');
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? `Aufnahme konnte nicht gespeichert werden: ${err.message}`
            : 'Aufnahme konnte nicht gespeichert werden.',
        );
      } finally {
        setIsProcessingClip(false);
        setLiveElapsed(0);
        setLiveLevel(0);
        setLivePeaks([]);
      }
    },
    [refreshProjectList, showToast],
  );

  // Initialize DB, capabilities, recorder, and player once on mount
  useEffect(() => {
    let active = true;

    const recorder = new VoiceRecorder({
      onLiveUpdate: ({ elapsed, level, peaks }) => {
        setLiveElapsed(elapsed);
        setLiveLevel(level);
        setLivePeaks([...peaks]);
      },
      onInterrupted: (result, reason) => {
        setIsRecording(false);
        void wakeLockRef.current?.release();
        setErrorBanner(reason);
        if (result) {
          void finalizeRecordingResult(result, replacingClipIdRef.current);
        }
      },
    });
    recorderRef.current = recorder;
    wakeLockRef.current = new ScreenWakeLock();

    const player = new TimelinePlayer({
      onTimeUpdate: (t) => setPlayheadTime(t),
      onStateChange: (playing) => setIsPlaying(playing),
      onEnded: () => setIsPlaying(false),
    });
    playerRef.current = player;

    void (async () => {
      try {
        const [caps, initial, allProjects] = await Promise.all([
          detectBrowserCapabilities(),
          ensureInitialProject(),
          listProjects(),
        ]);
        if (!active) return;
        setCapabilities(caps);
        setProject(initial.project);
        setClips(initial.clips);
        setProjects(allProjects);
        const total = initial.clips.reduce((s, c) => s + getClipEffectiveDuration(c), 0);
        setPlayheadTime(total);
      } catch (err) {
        if (!active) return;
        setErrorBanner(
          err instanceof Error
            ? `Projekt konnte nicht geladen werden: ${err.message}`
            : 'Lokaler Speicher (IndexedDB) konnte nicht geöffnet werden.',
        );
      } finally {
        if (active) setIsLoading(false);
      }
    })();

    return () => {
      active = false;
      void wakeLockRef.current?.release();
      recorder.dispose();
      player.dispose();
    };
  }, [finalizeRecordingResult]);

  const savedTotalDuration = useMemo(
    () => clips.reduce((sum, clip) => sum + getClipEffectiveDuration(clip), 0),
    [clips],
  );

  const isScrubbedMidTimeline =
    !isRecording &&
    !isPlaying &&
    clips.length > 0 &&
    savedTotalDuration > 0.25 &&
    playheadTime < savedTotalDuration - 0.12;

  const displayedTotalDuration =
    isRecording && !replacingClipId
      ? savedTotalDuration + liveElapsed
      : isPlaying || isScrubbedMidTimeline
        ? playheadTime
        : savedTotalDuration;

  const selectedClipIndex = useMemo(
    () => (selectedClipId ? clips.findIndex((c) => c.id === selectedClipId) : -1),
    [clips, selectedClipId],
  );
  const selectedClip = selectedClipIndex >= 0 ? clips[selectedClipIndex] : null;

  // Update project metadata and auto-save to IndexedDB
  const handleUpdateProject = useCallback(
    (patch: Partial<Project>) => {
      setProject((prev) => {
        if (!prev) return prev;
        const next: Project = { ...prev, ...patch };
        void saveProject(next).then(() => {
          void refreshProjectList();
        });
        return next;
      });
    },
    [refreshProjectList],
  );

  // Start / Stop recording
  const handleToggleRecord = useCallback(async () => {
    if (isProcessingClip || !project) return;
    setErrorBanner(null);

    const recorder = recorderRef.current;
    if (!recorder) return;

    if (isRecording) {
      triggerHaptic(10);
      try {
        const result = await recorder.stop();
        setIsRecording(false);
        void wakeLockRef.current?.release();
        await finalizeRecordingResult(result, replacingClipId);
      } catch (err) {
        setIsRecording(false);
        void wakeLockRef.current?.release();
        setErrorBanner(translateMicError(err));
      }
      return;
    }

    // Stop playback before starting a new recording
    playerRef.current?.stop();
    setLastRemovedClip(null);
    triggerHaptic(16);

    try {
      setLiveElapsed(0);
      setLiveLevel(0);
      setLivePeaks([]);
      await recorder.start({
        noiseSuppression: project.audioSettings.noiseReduction,
      });
      setIsRecording(true);
      void wakeLockRef.current?.acquire();
    } catch (err) {
      setIsRecording(false);
      void wakeLockRef.current?.release();
      setErrorBanner(translateMicError(err));
    }
  }, [isProcessingClip, project, isRecording, finalizeRecordingResult, replacingClipId]);

  // Hybrid Tap-OR-Hold support (100% inside direct iOS Safari user gesture!):
  // - Pressing down starts (or stops) immediately with 0ms lag.
  // - Quick tap (< 450ms) stays recording until the next tap.
  // - Press & hold (>= 450ms) stops automatically as soon as you lift your thumb.
  const handleRecordPointerDown = useCallback(() => {
    if (isProcessingClip || !project) return;
    lastPointerDownAtRef.current = performance.now();

    if (isRecording) {
      pressStartMsRef.current = null;
      pressStartedRecordingRef.current = false;
      void handleToggleRecord();
      return;
    }

    pressStartMsRef.current = performance.now();
    pressStartedRecordingRef.current = true;
    void handleToggleRecord();
  }, [isRecording, isProcessingClip, project, handleToggleRecord]);

  const handleRecordPointerUp = useCallback(() => {
    if (!pressStartedRecordingRef.current || pressStartMsRef.current === null) return;
    const heldMs = performance.now() - pressStartMsRef.current;
    pressStartMsRef.current = null;
    pressStartedRecordingRef.current = false;

    if (heldMs >= 450 && recorderRef.current?.isRecording) {
      void handleToggleRecord();
    }
  }, [handleToggleRecord]);

  const handleRecordPointerCancel = useCallback(() => {
    pressStartMsRef.current = null;
    pressStartedRecordingRef.current = false;
  }, []);

  const handleRecordClick = useCallback(() => {
    if (performance.now() - lastPointerDownAtRef.current < 600) {
      return;
    }
    // Keyboard activation (Enter / Space)
    void handleToggleRecord();
  }, [handleToggleRecord]);

  // Restore recently undone/deleted clip within 5s safety window
  const handleRestoreLastRemoved = useCallback(async () => {
    if (!lastRemovedClip || !project || isRecording) return;
    const { clip, index } = lastRemovedClip;
    const insertAt = Math.max(0, Math.min(index, clips.length));
    const nextClips = [...clips];
    nextClips.splice(insertAt, 0, clip);

    const savedProject = await saveClipAndUpdateProject(project, clip, nextClips);
    setClips(nextClips);
    setProject(savedProject);
    setLastRemovedClip(null);
    const nextTotal = nextClips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    setPlayheadTime(nextTotal);
    void refreshProjectList();
    showToast('Abschnitt wiederhergestellt', 2000);
  }, [lastRemovedClip, project, isRecording, clips, refreshProjectList, showToast]);

  // 1-Click Undo Last Clip (with 5-second restore safety net in toast)
  const handleUndoLastClip = useCallback(async () => {
    if (isRecording || isProcessingClip || !project || clips.length === 0) return;
    playerRef.current?.stop();
    triggerHaptic([10, 30, 10]);

    const removedIndex = clips.length - 1;
    const lastClip = clips[removedIndex];
    const remaining = clips.slice(0, -1);

    playerRef.current?.evictBuffer(lastClip.id);
    if (selectedClipId === lastClip.id) setSelectedClipId(null);
    if (replacingClipId === lastClip.id) setReplacingClipId(null);

    const updatedProject = await removeClipAndUpdateProject(project, lastClip.id, remaining);
    setClips(remaining);
    setProject(updatedProject);
    setLastRemovedClip({ clip: lastClip, index: removedIndex });
    const nextTotal = remaining.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    setPlayheadTime(nextTotal);
    void refreshProjectList();
    showToast('Letzter Abschnitt entfernt', 5000, true);
  }, [
    isRecording,
    isProcessingClip,
    project,
    clips,
    selectedClipId,
    replacingClipId,
    refreshProjectList,
    showToast,
  ]);

  // Quick-Sound-Bar handlers directly on the main screen
  const handleSelectQuickPreset = useCallback(
    (preset: VoicePreset) => {
      if (!project) return;
      const nextSettings = { ...project.audioSettings, voicePreset: preset };
      handleUpdateProject({ audioSettings: nextSettings });
      if (isPlaying && clips.length > 0) {
        const startAt = playheadTime >= savedTotalDuration - 0.12 ? 0 : playheadTime;
        void playerRef.current?.playTimeline(clips, startAt, nextSettings);
      } else if (clips.length > 0) {
        showToast(`Klang: ${VOICE_PRESET_INFO[preset].label}`, 1600);
      }
    },
    [project, handleUpdateProject, isPlaying, clips, playheadTime, savedTotalDuration, showToast],
  );

  const handleToggleQuickAudio = useCallback(
    (key: 'noiseReduction' | 'normalizeLoudness' | 'trimSilence') => {
      if (!project) return;
      const nextVal = !project.audioSettings[key];
      const nextSettings = { ...project.audioSettings, [key]: nextVal };
      handleUpdateProject({ audioSettings: nextSettings });
      if (isPlaying && clips.length > 0 && (key === 'noiseReduction' || key === 'normalizeLoudness')) {
        const startAt = playheadTime >= savedTotalDuration - 0.12 ? 0 : playheadTime;
        void playerRef.current?.playTimeline(clips, startAt, nextSettings);
      } else {
        const label =
          key === 'noiseReduction'
            ? 'Rauschfilter'
            : key === 'normalizeLoudness'
              ? 'Normalisierung'
              : 'Stille entfernen';
        showToast(`${label}: ${nextVal ? 'An' : 'Aus'}`, 1600);
      }
    },
    [project, handleUpdateProject, isPlaying, clips, playheadTime, savedTotalDuration, showToast],
  );

  // Play / Stop entire timeline gaplessly starting from the centered white playhead line!
  const handleTogglePlayAll = useCallback(async () => {
    if (isRecording || isPreparingPlay || clips.length === 0) return;
    setErrorBanner(null);

    const player = playerRef.current;
    if (!player) return;

    if (isPlaying) {
      player.stop();
      return;
    }

    setIsPreparingPlay(true);
    try {
      // Starts right at the white playhead line (wraps to 0 only when already at the very end)
      const startAt = playheadTime >= savedTotalDuration - 0.12 ? 0 : Math.max(0, playheadTime);
      await player.playTimeline(clips, startAt, project?.audioSettings);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? `Wiedergabe fehlgeschlagen: ${err.message}` : 'Wiedergabe fehlgeschlagen.',
      );
    } finally {
      setIsPreparingPlay(false);
    }
  }, [isRecording, isPreparingPlay, clips, isPlaying, playheadTime, savedTotalDuration, project?.audioSettings]);

  // Play only selected clip
  const handlePlaySelectedClip = useCallback(async () => {
    if (!selectedClip || isRecording) return;
    const player = playerRef.current;
    if (!player) return;

    let clipStart = 0;
    for (let i = 0; i < selectedClipIndex; i++) {
      clipStart += getClipEffectiveDuration(clips[i]);
    }

    try {
      await player.playSingleClip(selectedClip, clipStart, project?.audioSettings);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? `Wiedergabe fehlgeschlagen: ${err.message}` : 'Wiedergabe fehlgeschlagen.',
      );
    }
  }, [selectedClip, selectedClipIndex, clips, isRecording, project?.audioSettings]);

  // Delete specific selected clip
  const handleDeleteSelectedClip = useCallback(async () => {
    if (!selectedClip || !project || isRecording) return;
    playerRef.current?.stop();

    const remaining = clips.filter((c) => c.id !== selectedClip.id);
    playerRef.current?.evictBuffer(selectedClip.id);
    setSelectedClipId(null);
    if (replacingClipId === selectedClip.id) setReplacingClipId(null);

    const updatedProject = await removeClipAndUpdateProject(project, selectedClip.id, remaining);
    setClips(remaining);
    setProject(updatedProject);
    setLastRemovedClip({ clip: selectedClip, index: selectedClipIndex });
    const nextTotal = remaining.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    setPlayheadTime(Math.min(playheadTime, nextTotal));
    void refreshProjectList();
    showToast('Abschnitt gelöscht', 5000, true);
  }, [selectedClip, selectedClipIndex, project, isRecording, clips, replacingClipId, playheadTime, refreshProjectList, showToast]);

  // Reorder selected clip left / right
  const handleMoveSelectedClip = useCallback(
    async (direction: -1 | 1) => {
      if (!project || selectedClipIndex < 0 || isRecording) return;
      const targetIdx = selectedClipIndex + direction;
      if (targetIdx < 0 || targetIdx >= clips.length) return;

      playerRef.current?.stop();
      const reordered = [...clips];
      const [moved] = reordered.splice(selectedClipIndex, 1);
      reordered.splice(targetIdx, 0, moved);

      setClips(reordered);
      const updated = await saveProject({
        ...project,
        clipIds: reordered.map((c) => c.id),
      });
      setProject(updated);
      void refreshProjectList();
    },
    [project, selectedClipIndex, isRecording, clips, refreshProjectList],
  );

  // Trim selected clip start / end
  const handleTrimSelectedClip = useCallback(
    async (trimStart: number, trimEnd: number) => {
      if (!selectedClip || !project) return;
      playerRef.current?.stop();

      const updatedClip: AudioClip = {
        ...selectedClip,
        trimStart,
        trimEnd,
      };
      const nextClips = clips.map((c) => (c.id === updatedClip.id ? updatedClip : c));
      setClips(nextClips);

      await saveClip(updatedClip);
      const updatedProject = await saveProject({
        ...project,
        totalDuration: nextClips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0),
      });
      setProject(updatedProject);
      void refreshProjectList();
    },
    [selectedClip, project, clips, refreshProjectList],
  );

  // Project Management Handlers
  const openProjectById = useCallback(async (projectId: string) => {
    playerRef.current?.stop();
    recorderRef.current?.releaseStream();
    const target = await getProject(projectId);
    if (!target) return;
    const loadedClips = await getProjectClips(target);
    playerRef.current?.clearCache();
    setProject(target);
    setClips(loadedClips);
    setSelectedClipId(null);
    setReplacingClipId(null);
    setLastProjectId(target.id);
    const total = loadedClips.reduce((sum, c) => sum + getClipEffectiveDuration(c), 0);
    setPlayheadTime(total);
    setView('recorder');
  }, []);

  const handleCreateProject = useCallback(async () => {
    const count = projects.length + 1;
    const fresh = createDefaultProject(`Voiceover ${count}`);
    await saveProject(fresh);
    await refreshProjectList();
    await openProjectById(fresh.id);
    showToast('Neues Voiceover erstellt');
  }, [projects.length, refreshProjectList, openProjectById, showToast]);

  const handleRenameProject = useCallback(
    async (projectId: string, newName: string) => {
      const updated = await renameProject(projectId, newName);
      if (updated && project?.id === projectId) {
        setProject(updated);
      }
      await refreshProjectList();
    },
    [project?.id, refreshProjectList],
  );

  const handleDuplicateProject = useCallback(
    async (projectId: string) => {
      const copy = await duplicateProject(projectId);
      if (copy) {
        await refreshProjectList();
        showToast('Projekt dupliziert');
      }
    },
    [refreshProjectList, showToast],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      await deleteProject(projectId);
      const remaining = await listProjects();
      setProjects(remaining);

      if (project?.id === projectId) {
        if (remaining.length > 0) {
          const next = remaining[0];
          const nextClips = await getProjectClips(next);
          setProject(next);
          setClips(nextClips);
          setLastProjectId(next.id);
        } else {
          const fresh = createDefaultProject('Neues Voiceover');
          await saveProject(fresh);
          setProject(fresh);
          setClips([]);
          setProjects([fresh]);
          setLastProjectId(fresh.id);
        }
      }
      showToast('Projekt gelöscht');
    },
    [project?.id, showToast],
  );

  if (isLoading || !project) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          VoiceCut wird geladen …
        </div>
      </div>
    );
  }

  if (view === 'projects') {
    return (
      <ProjectsView
        projects={projects}
        activeProjectId={project.id}
        onCreateProject={() => void handleCreateProject()}
        onOpenProject={(id) => void openProjectById(id)}
        onRenameProject={(id, name) => void handleRenameProject(id, name)}
        onDuplicateProject={(id) => void handleDuplicateProject(id)}
        onDeleteProject={(id) => void handleDeleteProject(id)}
      />
    );
  }

  const targetDiff =
    project.targetDuration !== null ? displayedTotalDuration - project.targetDuration : null;
  const isOverTarget = targetDiff !== null && targetDiff > 0.5;
  const isNearTarget = targetDiff !== null && targetDiff >= -2 && targetDiff <= 0.5 && displayedTotalDuration > 0;

  return (
    <div className="safe-top safe-bottom mx-auto flex h-full w-full max-w-lg flex-col justify-between px-4">
      {/* Top Bar */}
      <header className="flex items-center justify-between py-2">
        <button
          type="button"
          data-testid="open-projects-btn"
          onClick={() => {
            if (isRecording) return;
            playerRef.current?.stop();
            recorderRef.current?.releaseStream();
            void refreshProjectList();
            setView('projects');
          }}
          disabled={isRecording}
          className="flex min-w-0 items-center gap-1 rounded-xl py-1 pr-2 text-left transition-opacity disabled:opacity-40"
        >
          <ChevronLeft size={22} style={{ color: 'var(--text-secondary)' }} />
          <div className="min-w-0">
            <div className="truncate text-lg font-bold tracking-tight">VoiceCut</div>
            {project.name !== 'Mein erstes Voiceover' && (
              <div
                className="truncate text-[11px] leading-tight"
                style={{ color: 'var(--text-muted)' }}
              >
                {project.name}
              </div>
            )}
          </div>
        </button>

        <div className="flex items-center gap-1.5">
          {(project.audioSettings.voicePreset !== 'original' ||
            project.audioSettings.noiseReduction) && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              disabled={isRecording}
              aria-label="Aktive Klangeinstellungen"
              className="flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-opacity disabled:opacity-40"
              style={{
                backgroundColor: 'rgba(31, 122, 112, 0.2)',
                color: 'var(--clip-teal-border)',
              }}
            >
              <Sparkles size={12} />
              <span>
                {project.audioSettings.voicePreset !== 'original'
                  ? VOICE_PRESET_INFO[project.audioSettings.voicePreset].shortLabel
                  : 'Filter'}
              </span>
            </button>
          )}

          {!project.teleprompterVisible && (
            <button
              type="button"
              onClick={() => handleUpdateProject({ teleprompterVisible: true })}
              aria-label="Teleprompter einblenden"
              title="Teleprompter einblenden"
              className="flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
              }}
            >
              <FileText size={16} />
              <span>Text</span>
            </button>
          )}

          <button
            type="button"
            data-testid="open-settings-btn"
            onClick={() => setShowSettings(true)}
            disabled={isRecording}
            aria-label="Einstellungen öffnen"
            className="flex h-10 w-10 items-center justify-center rounded-xl transition-opacity disabled:opacity-40"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Settings size={21} />
          </button>
        </div>
      </header>

      {/* Main Content Stack */}
      <main className="flex flex-1 flex-col justify-between gap-3 overflow-y-auto py-1">
        {/* Optional Teleprompter */}
        <TeleprompterCard
          project={project}
          isRecording={isRecording}
          onUpdateProject={handleUpdateProject}
        />

        {/* Error / Interruption Banner */}
        {errorBanner && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'rgba(240, 50, 75, 0.12)',
              borderColor: 'rgba(240, 50, 75, 0.3)',
              color: 'var(--accent-red)',
            }}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Hinweis schließen"
              className="shrink-0 opacity-80"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {/* Center Duration Timer & Target Comparison */}
        <section className="my-auto flex flex-col items-center py-1 text-center">
          <div
            data-testid="duration-display"
            className="text-4xl font-bold tracking-tight tabular-nums sm:text-[42px]"
            style={{
              color: isRecording ? 'var(--accent-red)' : 'var(--text-primary)',
            }}
          >
            {formatTimeCentis(displayedTotalDuration)}
          </div>

          <div
            data-testid="clip-count-summary"
            className="mt-1 flex flex-wrap items-center justify-center gap-1.5 text-xs font-medium tabular-nums"
            style={{ color: 'var(--text-secondary)' }}
          >
            {isScrubbedMidTimeline && (
              <>
                <span style={{ color: 'var(--clip-teal-border)' }}>
                  Gesamt {formatTimeCentis(savedTotalDuration)}
                </span>
                <span>·</span>
              </>
            )}
            <span>
              {clips.length} {clips.length === 1 ? 'Audioabschnitt' : 'Audioabschnitte'}
            </span>
            {project.targetDuration !== null && (
              <>
                <span>·</span>
                <span
                  style={{
                    color: isOverTarget
                      ? 'var(--accent-red)'
                      : isNearTarget
                        ? 'var(--clip-teal-border)'
                        : 'var(--text-secondary)',
                  }}
                >
                  Ziel {formatTimeShort(project.targetDuration)}
                  {isOverTarget ? ` (+${Math.round(targetDiff!)}s)` : ''}
                </span>
              </>
            )}
          </div>

          {/* Target progress bar (subtle) */}
          {project.targetDuration !== null && project.targetDuration > 0 && (
            <div
              className="mt-2 h-1 w-36 overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${Math.min(100, (displayedTotalDuration / project.targetDuration) * 100)}%`,
                  backgroundColor: isOverTarget
                    ? 'var(--accent-red)'
                    : 'var(--clip-teal-border)',
                }}
              />
            </div>
          )}

          {/* Optional Microphone Level Meter */}
          {project.audioSettings.showMicLevel && (
            <div className="mt-2.5 flex items-center gap-2">
              <span className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Pegel
              </span>
              <div
                className="h-1.5 w-32 overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-75"
                  style={{
                    width: `${isRecording ? Math.min(100, Math.round(liveLevel * 100)) : 0}%`,
                    backgroundColor:
                      liveLevel > 0.85 ? 'var(--accent-red)' : 'var(--clip-teal-border)',
                  }}
                />
              </div>
            </div>
          )}
        </section>

        {/* Horizontal Audio Timeline */}
        <section aria-label="Audio-Timeline" className="w-full">
          <AudioTimeline
            clips={clips}
            selectedClipId={selectedClipId}
            replacingClipId={replacingClipId}
            isRecording={isRecording}
            liveRecordingElapsed={liveElapsed}
            liveRecordingPeaks={livePeaks}
            playheadTime={playheadTime}
            isPlaying={isPlaying}
            targetDuration={project.targetDuration}
            onSelectClip={(id) => {
              setSelectedClipId(id);
              if (id !== replacingClipId) setReplacingClipId(null);
            }}
            onSeek={(sec) => {
              setPlayheadTime(sec);
              if (isPlaying) {
                void playerRef.current?.playTimeline(clips, sec, project.audioSettings);
              }
            }}
            onUserScrubStart={() => {
              playerRef.current?.stop();
            }}
          />
        </section>

        {/* Direct Main-Screen Quick-Sound & Filter Bar (hidden only while editing a selected clip) */}
        {!selectedClip && (
          <QuickSoundBar
            settings={project.audioSettings}
            disabled={isRecording}
            onSelectPreset={handleSelectQuickPreset}
            onToggleSetting={handleToggleQuickAudio}
          />
        )}

        {/* Contextual Clip Editor (only visible when a clip is selected) */}
        {selectedClip && !isRecording && (
          <ClipActionBar
            clip={selectedClip}
            clipIndex={selectedClipIndex}
            totalClips={clips.length}
            isPlaying={isPlaying}
            isReplacingArmed={replacingClipId === selectedClip.id}
            onPlaySolo={() => void handlePlaySelectedClip()}
            onStopPlay={() => playerRef.current?.stop()}
            onToggleReplace={() =>
              setReplacingClipId((prev) => (prev === selectedClip.id ? null : selectedClip.id))
            }
            onMoveLeft={() => void handleMoveSelectedClip(-1)}
            onMoveRight={() => void handleMoveSelectedClip(1)}
            onUpdateTrim={(start, end) => void handleTrimSelectedClip(start, end)}
            onDelete={() => void handleDeleteSelectedClip()}
            onClose={() => {
              setSelectedClipId(null);
              setReplacingClipId(null);
            }}
          />
        )}
      </main>

      {/* Subtle Toast Feedback with optional 5s Restore button */}
      {toast && (
        <div
          role="status"
          className="fixed top-14 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-full px-4 py-1.5 text-xs font-medium shadow-lg"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <span>{toast}</span>
          {lastRemovedClip && !isRecording && (
            <button
              type="button"
              data-testid="restore-undo-btn"
              onClick={() => void handleRestoreLastRemoved()}
              className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor: 'rgba(44, 156, 144, 0.22)',
                color: 'var(--clip-teal-border)',
              }}
            >
              Wiederherstellen
            </button>
          )}
        </div>
      )}

      {/* Bottom One-Handed Controls */}
      <footer className="mt-2 space-y-4 pt-1">
        <div className="grid grid-cols-3 items-center">
          {/* Undo Last Clip */}
          <div className="flex justify-center">
            <button
              type="button"
              data-testid="undo-btn"
              onClick={() => void handleUndoLastClip()}
              disabled={isRecording || isProcessingClip || clips.length === 0}
              className="flex min-w-[76px] flex-col items-center gap-1.5 rounded-2xl py-2 transition-opacity active:scale-95 disabled:opacity-30"
              style={{ color: 'var(--text-primary)' }}
            >
              <span
                className="flex h-11 w-11 items-center justify-center rounded-full"
                style={{ backgroundColor: 'var(--bg-card)' }}
              >
                <RotateCcw size={20} />
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Rückgängig
              </span>
            </button>
          </div>

          {/* Big Red Record / Stop Button */}
          <div className="flex flex-col items-center gap-1.5">
            <div className="relative flex items-center justify-center">
              {isRecording && (
                <span
                  className="animate-record-pulse pointer-events-none absolute inset-0 rounded-full"
                  style={{ backgroundColor: 'var(--accent-red)' }}
                />
              )}
              <button
                type="button"
                data-testid="record-btn"
                onPointerDown={handleRecordPointerDown}
                onPointerUp={handleRecordPointerUp}
                onPointerCancel={handleRecordPointerCancel}
                onClick={handleRecordClick}
                disabled={isProcessingClip}
                aria-label={
                  isRecording
                    ? 'Aufnahme stoppen'
                    : replacingClipId
                      ? 'Ausgewählten Abschnitt neu aufnehmen'
                      : 'Aufnehmen'
                }
                className="relative flex h-[76px] w-[76px] select-none items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95 disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent-red)',
                  WebkitTouchCallout: 'none',
                  boxShadow: isRecording
                    ? '0 0 28px rgba(240, 50, 75, 0.55)'
                    : '0 8px 24px rgba(240, 50, 75, 0.35)',
                }}
              >
                {isRecording ? (
                  <Square size={28} fill="currentColor" className="rounded-xs" />
                ) : (
                  <Mic size={32} />
                )}
              </button>
            </div>
            <span
              className="text-xs font-semibold"
              style={{
                color: isRecording ? 'var(--accent-red)' : 'var(--text-secondary)',
              }}
            >
              {isRecording ? 'Stopp' : replacingClipId ? 'Ersetzen' : 'Aufnehmen'}
            </span>
          </div>

          {/* Play / Stop All */}
          <div className="flex justify-center">
            <button
              type="button"
              data-testid="play-btn"
              onClick={() => void handleTogglePlayAll()}
              disabled={isRecording || isProcessingClip || isPreparingPlay || clips.length === 0}
              className="flex min-w-[76px] flex-col items-center gap-1.5 rounded-2xl py-2 transition-opacity active:scale-95 disabled:opacity-30"
              style={{ color: 'var(--text-primary)' }}
            >
              <span
                className="flex h-11 w-11 items-center justify-center rounded-full"
                style={{
                  backgroundColor: isPlaying ? 'var(--clip-teal)' : 'var(--bg-card)',
                  color: isPlaying ? '#ffffff' : 'var(--text-primary)',
                }}
              >
                {isPreparingPlay ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : isPlaying ? (
                  <Square size={18} fill="currentColor" />
                ) : (
                  <Play size={20} className="ml-0.5" />
                )}
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {isPreparingPlay ? 'Lädt …' : isPlaying ? 'Stopp' : 'Anhören'}
              </span>
            </button>
          </div>
        </div>

        {/* Full-Width Export CTA Button */}
        <button
          type="button"
          data-testid="export-btn"
          onClick={() => {
            playerRef.current?.stop();
            setShowExport(true);
          }}
          disabled={isRecording || isProcessingClip || clips.length === 0}
          className="flex h-[54px] w-full items-center justify-center gap-2.5 rounded-2xl text-[15px] font-semibold shadow-sm transition-all active:scale-[0.99] disabled:opacity-35"
          style={{
            backgroundColor: 'var(--cta-bg)',
            color: 'var(--cta-text)',
          }}
        >
          <Download size={19} />
          <span>Audio exportieren</span>
        </button>
      </footer>

      {/* Bottom Sheets */}
      {showExport && (
        <ExportSheet
          project={project}
          clips={clips}
          totalDuration={savedTotalDuration}
          bufferCache={playerRef.current?.getCache() ?? new Map()}
          capabilities={capabilities}
          onRenameProject={(newName) => void handleRenameProject(project.id, newName)}
          onClose={() => setShowExport(false)}
        />
      )}

      {showSettings && (
        <SettingsSheet
          theme={theme}
          project={project}
          hasClips={clips.length > 0}
          isPlaying={isPlaying}
          onToggleTestPlay={() => void handleTogglePlayAll()}
          onChangeTheme={setTheme}
          onUpdateProject={handleUpdateProject}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
