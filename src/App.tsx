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
  Loader2,
  Upload,
  Trash2,
} from 'lucide-react';
import {
  getClipEffectiveDuration,
  getClipGapBefore,
  getClipSpeed,
  getClipTimelineSpan,
  VOICE_PRESET_INFO,
  type AudioClip,
  type AudioEnhancementSettings,
  type BackgroundMusic,
  type BrowserCapabilities,
  type ClipAudioEffects,
  type ExportFormat,
  type Project,
  type ThemeMode,
  type VoicePreset,
} from './types';
import {
  clearAllProjectAudio,
  createDefaultProject,
  deleteProject,
  deleteProjectMusic,
  duplicateProject,
  ensureInitialProject,
  getProject,
  getProjectClips,
  getProjectMusic,
  listProjects,
  removeClipAndUpdateProject,
  renameProject,
  replaceClipAndUpdateProject,
  saveClip,
  saveClipAndUpdateProject,
  saveMultipleClipsAndProject,
  saveProject,
  saveProjectMusic,
  setLastProjectId,
} from './storage/db';
import { detectBrowserCapabilities } from './audio/capabilities';
import { decodeBlobToAudioBuffer, extractWaveformPeaks } from './audio/processor';
import { translateMicError, VoiceRecorder, type RecordingResult } from './audio/recorder';
import { TimelinePlayer } from './audio/player';
import { createId, formatTimeCentis, formatTimeShort } from './utils/format';
import { ScreenWakeLock, triggerHaptic } from './utils/device';
import { TeleprompterCard } from './components/TeleprompterCard';
import { AudioTimeline, type AudioTimelineHandle } from './components/AudioTimeline';
import { QuickSoundBar } from './components/QuickSoundBar';
import { ClipActionBar } from './components/ClipActionBar';
import { MusicControlsBar } from './components/MusicControlsBar';
import { ExportSheet } from './components/ExportSheet';
import {
  DEFAULT_EXPORT_FORMAT_KEY,
  loadDefaultExportFormat,
  SettingsSheet,
} from './components/SettingsSheet';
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
  const [defaultExportFormat, setDefaultExportFormat] = useState<ExportFormat>(
    loadDefaultExportFormat,
  );
  const [view, setView] = useState<'recorder' | 'projects'>('recorder');
  const [isLoading, setIsLoading] = useState(true);

  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [clips, setClips] = useState<AudioClip[]>([]);
  const [music, setMusic] = useState<BackgroundMusic | null>(null);

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [musicSelected, setMusicSelected] = useState(false);
  const [replacingClipId, setReplacingClipId] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [isStartingRecord, setIsStartingRecord] = useState(false);
  const [pendingGapBefore, setPendingGapBefore] = useState(0);
  const [isProcessingClip, setIsProcessingClip] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isPreparingPlay, setIsPreparingPlay] = useState(false);
  const [playheadTime, setPlayheadTime] = useState(0);

  const [showExport, setShowExport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showClearAllConfirm, setShowClearAllConfirm] = useState(false);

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
    supportsMP4VideoExport: false,
    isIOS: false,
    isSafari: false,
  });

  // High-frequency 60fps DOM refs (bypass React re-render loop for silky mobile smoothness!)
  const timelineRef = useRef<AudioTimelineHandle | null>(null);
  const timerElRef = useRef<HTMLDivElement | null>(null);
  const micMeterBarRef = useRef<HTMLDivElement | null>(null);
  const importVoiceInputRef = useRef<HTMLInputElement | null>(null);
  const importMusicInputRef = useRef<HTMLInputElement | null>(null);

  const recorderRef = useRef<VoiceRecorder | null>(null);
  const playerRef = useRef<TimelinePlayer | null>(null);
  const wakeLockRef = useRef<ScreenWakeLock | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const liveReplayTimerRef = useRef<number | null>(null);
  const projectSaveTimerRef = useRef<number | null>(null);
  const recordMutexRef = useRef(false);
  const stoppingInProgressRef = useRef(false);
  const pendingStartAfterStopRef = useRef(false);
  const recordingStartedAtMsRef = useRef<number | null>(null);
  const pressStartedRecordingRef = useRef(false);
  const lastPointerActivityAtRef = useRef(0);

  const projectRef = useRef<Project | null>(null);
  const clipsRef = useRef<AudioClip[]>([]);
  const musicRef = useRef<BackgroundMusic | null>(null);
  const replacingClipIdRef = useRef<string | null>(null);
  const savedTotalDurationRef = useRef(0);
  const livePlayheadRef = useRef(0);
  const pendingGapBeforeRef = useRef(0);

  projectRef.current = project;
  clipsRef.current = clips;
  musicRef.current = music;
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

  // Apply theme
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

  const savedTotalDuration = useMemo(
    () => clips.reduce((sum, clip) => sum + getClipTimelineSpan(clip), 0),
    [clips],
  );
  savedTotalDurationRef.current = savedTotalDuration;

  // Finalize a recorded audio blob IMMEDIATELY (0ms non-blocking!) so user can start
  // the next sentence right away, while high-res waveform & exact decode refine silently in background!
  const finalizeRecordingResult = useCallback(
    async (result: RecordingResult, replaceTargetId: string | null) => {
      const currentProject = projectRef.current;
      const currentClips = clipsRef.current;
      if (!currentProject) return;

      if (!result.blob || result.blob.size === 0) {
        setErrorBanner('Die Aufnahme war leer. Bitte sprich etwas länger und versuche es erneut.');
        return;
      }

      if (micMeterBarRef.current) micMeterBarRef.current.style.width = '0%';

      // 1. Add clip IMMEDIATELY using approxDuration + livePeaks -> 0ms wait before next sentence!
      const capturedGap = replaceTargetId ? 0 : pendingGapBeforeRef.current;
      pendingGapBeforeRef.current = 0;
      setPendingGapBefore(0);

      const newClip: AudioClip = {
        id: createId('clip'),
        projectId: currentProject.id,
        blob: result.blob,
        mimeType: result.mimeType,
        duration: result.approxDuration,
        trimStart: 0,
        trimEnd: result.approxDuration,
        peaks: result.livePeaks,
        createdAt: Date.now(),
        gapBefore: capturedGap > 0.05 ? capturedGap : undefined,
      };

      let nextClips: AudioClip[];
      if (replaceTargetId) {
        const targetIdx = currentClips.findIndex((c) => c.id === replaceTargetId);
        if (targetIdx !== -1) {
          nextClips = [...currentClips];
          nextClips[targetIdx] = {
            ...newClip,
            gapBefore: currentClips[targetIdx].gapBefore,
          };
          playerRef.current?.evictBuffer(replaceTargetId);
        } else {
          nextClips = [...currentClips, newClip];
        }
        setReplacingClipId(null);
        setSelectedClipId(newClip.id);
      } else {
        nextClips = [...currentClips, newClip];
        setSelectedClipId(null);
      }

      clipsRef.current = nextClips;
      setClips(nextClips);
      const immediateTotal = nextClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
      savedTotalDurationRef.current = immediateTotal;
      livePlayheadRef.current = immediateTotal;
      setPlayheadTime(immediateTotal);

      if (replaceTargetId) {
        showToast('Abschnitt ersetzt');
      }

      // 2. Persist immediately to IndexedDB
      try {
        const savedProject = replaceTargetId
          ? await replaceClipAndUpdateProject(currentProject, replaceTargetId, newClip, nextClips)
          : await saveClipAndUpdateProject(currentProject, newClip, nextClips);
        projectRef.current = savedProject;
        setProject(savedProject);
        void refreshProjectList();
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? `Aufnahme konnte nicht gespeichert werden: ${err.message}`
            : 'Aufnahme konnte nicht gespeichert werden.',
        );
        return;
      }

      // 3. Silently decode exact sample duration & high-res peaks in background (never blocks next take!)
      void (async () => {
        try {
          const ctx = await playerRef.current?.ensureContext();
          const decodedBuffer = await decodeBlobToAudioBuffer(result.blob, ctx);
          if (!decodedBuffer || !Number.isFinite(decodedBuffer.duration) || decodedBuffer.duration <= 0) {
            return;
          }
          playerRef.current?.cacheBuffer(newClip.id, decodedBuffer);
          const exactDuration = decodedBuffer.duration;
          const exactPeaks = extractWaveformPeaks(decodedBuffer);

          // Only update clip if it still exists in the current project (wasn't undone/deleted),
          // preserving any user trim or label edits made in the meantime.
          const existing = clipsRef.current.find((c) => c.id === newClip.id);
          if (!existing) return;

          const untouchedTrimEnd = Math.abs(existing.trimEnd - existing.duration) < 0.05;
          const refinedClip: AudioClip = {
            ...existing,
            duration: exactDuration,
            trimStart: Math.min(existing.trimStart, Math.max(0, exactDuration - 0.05)),
            trimEnd: untouchedTrimEnd
              ? exactDuration
              : Math.min(existing.trimEnd, exactDuration),
            peaks: exactPeaks,
          };
          const updatedList = clipsRef.current.map((c) => (c.id === newClip.id ? refinedClip : c));
          clipsRef.current = updatedList;
          setClips(updatedList);
          await saveClip(refinedClip);

          const latestProj = projectRef.current;
          if (latestProj && latestProj.id === currentProject.id) {
            const exactTotal = updatedList.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
            savedTotalDurationRef.current = exactTotal;
            if (!recorderRef.current?.isRecording && !playerRef.current?.isPlaying) {
              livePlayheadRef.current = exactTotal;
              setPlayheadTime(exactTotal);
            }
            const updatedProj = await saveProject({ ...latestProj, totalDuration: exactTotal });
            projectRef.current = updatedProj;
            setProject(updatedProj);
            void refreshProjectList();
          }
        } catch {
          // Keep approxDuration and livePeaks gracefully
        }
      })();
    },
    [refreshProjectList, showToast],
  );

  // Initialize DB, capabilities, 60fps ref-driven recorder & player once on mount
  useEffect(() => {
    let active = true;

    const recorder = new VoiceRecorder({
      onLiveUpdate: ({ elapsed, level }) => {
        // Direct 60fps DOM/Canvas updates — ZERO React state re-renders!
        timelineRef.current?.syncLiveRecording(elapsed, level);
        if (timerElRef.current) {
          const total = replacingClipIdRef.current
            ? elapsed
            : savedTotalDurationRef.current + pendingGapBeforeRef.current + elapsed;
          timerElRef.current.textContent = formatTimeCentis(total);
        }
        if (micMeterBarRef.current) {
          micMeterBarRef.current.style.width = `${Math.min(100, Math.round(level * 100))}%`;
          micMeterBarRef.current.style.backgroundColor =
            level > 0.85 ? 'var(--accent-red)' : 'var(--clip-teal-border)';
        }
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
      onTimeUpdate: (t) => {
        // Direct 60fps DOM scroll & timer text update — ZERO React state re-renders!
        livePlayheadRef.current = t;
        timelineRef.current?.syncPlayheadPosition(t);
        if (timerElRef.current) {
          timerElRef.current.textContent = formatTimeCentis(t);
        }
      },
      onStateChange: (playing) => {
        setIsPlaying(playing);
        if (!playing) {
          // Commit exact final playhead position back to React state when stopped/finished
          setPlayheadTime(livePlayheadRef.current);
        }
      },
      onEnded: () => {
        setIsPlaying(false);
        setPlayheadTime(livePlayheadRef.current);
      },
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
        setMusic(initial.music);
        setProjects(allProjects);
        const total = initial.clips.reduce((s, c) => s + getClipTimelineSpan(c), 0);
        livePlayheadRef.current = total;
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
      if (liveReplayTimerRef.current !== null) window.clearTimeout(liveReplayTimerRef.current);
      if (projectSaveTimerRef.current !== null) {
        window.clearTimeout(projectSaveTimerRef.current);
        projectSaveTimerRef.current = null;
        if (projectRef.current) void saveProject(projectRef.current);
      }
      void wakeLockRef.current?.release();
      recorder.dispose();
      player.dispose();
    };
  }, [finalizeRecordingResult]);

  // Background prewarm of merged WAV mix -> makes tapping "Anhören" 0ms instant & 100% iOS gesture-safe!
  // Debounced at 900ms so rapid consecutive sentence-by-sentence takes never trigger heavy DSP on main thread.
  useEffect(() => {
    if (isRecording || isLoading || !project || clips.length === 0) return;
    const timer = window.setTimeout(() => {
      if (recorderRef.current?.isRecording) return;
      void playerRef.current?.prewarmMix(clips, project.audioSettings, music);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [clips, project, music, isRecording, isLoading]);

  const isScrubbedMidTimeline =
    !isRecording &&
    !isPlaying &&
    clips.length > 0 &&
    savedTotalDuration > 0.25 &&
    (playheadTime < savedTotalDuration - 0.12 || playheadTime > savedTotalDuration + 0.15);

  const displayedTotalDuration = isPlaying || isScrubbedMidTimeline ? playheadTime : savedTotalDuration;

  const selectedClipIndex = useMemo(
    () => (selectedClipId ? clips.findIndex((c) => c.id === selectedClipId) : -1),
    [clips, selectedClipId],
  );
  const selectedClip = selectedClipIndex >= 0 ? clips[selectedClipIndex] : null;

  // Check whether the white playhead line sits cleanly inside a clip so "✂️ Teilen" can split it!
  const splitTarget = useMemo(() => {
    if (isRecording || clips.length === 0) return null;
    let cursor = 0;
    for (let i = 0; i < clips.length; i++) {
      cursor += getClipGapBefore(clips[i]);
      const dur = getClipEffectiveDuration(clips[i]);
      const end = cursor + dur;
      if (playheadTime > cursor + 0.18 && playheadTime < end - 0.18) {
        return { clipIndex: i, offsetInClip: playheadTime - cursor };
      }
      cursor = end;
    }
    return null;
  }, [clips, playheadTime, isRecording]);

  // Update project metadata in 0ms UI state and debounce IndexedDB write (100ms) so typing/sliders stay 120fps!
  const handleUpdateProject = useCallback(
    (patch: Partial<Project>) => {
      setProject((prev) => {
        if (!prev) return prev;
        const next: Project = { ...prev, ...patch };
        projectRef.current = next;
        if (projectSaveTimerRef.current !== null) {
          window.clearTimeout(projectSaveTimerRef.current);
        }
        projectSaveTimerRef.current = window.setTimeout(() => {
          projectSaveTimerRef.current = null;
          const latest = projectRef.current ?? next;
          void saveProject(latest).then(() => {
            void refreshProjectList();
          });
        }, 100);
        return next;
      });
    },
    [refreshProjectList],
  );

  // Import external audio file as a Voice Clip on Spur 1!
  const handleImportVoiceFile = useCallback(
    async (file: File | undefined) => {
      if (!file || !project || isRecording) return;
      setErrorBanner(null);
      setIsProcessingClip(true);
      try {
        const ctx = await playerRef.current?.ensureContext();
        const decoded = await decodeBlobToAudioBuffer(file, ctx);
        const duration = decoded.duration;
        if (!Number.isFinite(duration) || duration <= 0.05) {
          throw new Error('Die Audiodatei ist zu kurz oder beschädigt.');
        }
        const peaks = extractWaveformPeaks(decoded);
        const cleanLabel = file.name.replace(/\.[^.]+$/, '').slice(0, 32);

        const newClip: AudioClip = {
          id: createId('clip'),
          projectId: project.id,
          blob: file,
          mimeType: file.type || 'audio/mpeg',
          duration,
          trimStart: 0,
          trimEnd: duration,
          peaks,
          createdAt: Date.now(),
          label: cleanLabel,
        };

        playerRef.current?.cacheBuffer(newClip.id, decoded);
        const nextClips = [...clips, newClip];
        const savedProject = await saveClipAndUpdateProject(project, newClip, nextClips);
        setClips(nextClips);
        setProject(savedProject);
        const nextTotal = nextClips.reduce((s, c) => s + getClipTimelineSpan(c), 0);
        livePlayheadRef.current = nextTotal;
        setPlayheadTime(nextTotal);
        void refreshProjectList();
        showToast(`Importiert: ${cleanLabel}`);
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? `Import fehlgeschlagen: ${err.message}`
            : 'Audiodatei konnte nicht importiert werden.',
        );
      } finally {
        setIsProcessingClip(false);
        if (importVoiceInputRef.current) importVoiceInputRef.current.value = '';
      }
    },
    [project, isRecording, clips, refreshProjectList, showToast],
  );

  // Import Background Music Track on Spur 2!
  const handleImportMusicFile = useCallback(
    async (file: File | undefined) => {
      if (!file || !project || isRecording) return;
      setErrorBanner(null);
      setIsProcessingClip(true);
      try {
        playerRef.current?.stop();
        const ctx = await playerRef.current?.ensureContext();
        const decoded = await decodeBlobToAudioBuffer(file, ctx);
        const duration = decoded.duration;
        if (!Number.isFinite(duration) || duration <= 0.1) {
          throw new Error('Musikdatei konnte nicht gelesen werden.');
        }

        const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Hintergrundmusik';
        const track: BackgroundMusic = {
          id: createId('mus'),
          projectId: project.id,
          name: cleanName,
          blob: file,
          mimeType: file.type || 'audio/mpeg',
          duration,
          volume: music?.volume ?? 0.22,
          ducking: music?.ducking ?? true,
          fadeOut: music?.fadeOut ?? true,
          startOffset: 0,
          peaks: extractWaveformPeaks(decoded, undefined, 8),
        };

        if (music) playerRef.current?.evictBuffer(music.id);
        playerRef.current?.cacheBuffer(track.id, decoded);
        await saveProjectMusic(track);
        setMusic(track);
        setSelectedClipId(null);
        setMusicSelected(true);
        showToast(`Musik hinzugefügt: ${cleanName}`);
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? `Musik konnte nicht geladen werden: ${err.message}`
            : 'Musikdatei konnte nicht geladen werden.',
        );
      } finally {
        setIsProcessingClip(false);
        if (importMusicInputRef.current) importMusicInputRef.current.value = '';
      }
    },
    [project, isRecording, music, showToast],
  );

  const handleUpdateMusic = useCallback(
    (patch: Partial<BackgroundMusic>) => {
      setMusic((prev) => {
        if (!prev) return prev;
        const next: BackgroundMusic = { ...prev, ...patch };
        playerRef.current?.setLiveMusicVolume(next.volume);
        if (playerRef.current?.isPlaying && clipsRef.current.length > 0) {
          if (liveReplayTimerRef.current !== null) window.clearTimeout(liveReplayTimerRef.current);
          liveReplayTimerRef.current = window.setTimeout(() => {
            const startAt =
              livePlayheadRef.current >= savedTotalDurationRef.current - 0.12
                ? 0
                : livePlayheadRef.current;
            void playerRef.current?.playTimeline(
              clipsRef.current,
              startAt,
              projectRef.current?.audioSettings,
              next,
            );
          }, 160);
        }
        void saveProjectMusic(next);
        return next;
      });
    },
    [],
  );

  const handleRemoveMusic = useCallback(async () => {
    if (!project || !music) return;
    playerRef.current?.stop();
    playerRef.current?.evictBuffer(music.id);
    await deleteProjectMusic(project.id);
    setMusic(null);
    setMusicSelected(false);
    showToast('Musik entfernt');
  }, [project, music, showToast]);

  const handleClearAllAudio = useCallback(async () => {
    if (!project || isRecording) return;
    playerRef.current?.stop();
    playerRef.current?.clearCache();
    triggerHaptic([14, 40, 14]);
    const clearedProject = await clearAllProjectAudio(project);
    setClips([]);
    setMusic(null);
    setProject(clearedProject);
    setSelectedClipId(null);
    setMusicSelected(false);
    setReplacingClipId(null);
    setLastRemovedClip(null);
    setShowClearAllConfirm(false);
    livePlayheadRef.current = 0;
    setPlayheadTime(0);
    if (timerElRef.current) timerElRef.current.textContent = formatTimeCentis(0);
    void refreshProjectList();
    showToast('Alle Aufnahmen gelöscht');
  }, [project, isRecording, refreshProjectList, showToast]);

  // CapCut-style Split Clip at White Playhead Line!
  const handleSplitAtPlayhead = useCallback(async () => {
    if (!splitTarget || !project || isRecording) return;
    playerRef.current?.stop();
    triggerHaptic(14);

    const { clipIndex, offsetInClip } = splitTarget;
    const target = clips[clipIndex];
    const splitPoint = Number(
      Math.min(target.trimEnd - 0.05, target.trimStart + offsetInClip * getClipSpeed(target)).toFixed(3),
    );

    const leftClip: AudioClip = {
      ...target,
      trimEnd: splitPoint,
    };
    const rightClip: AudioClip = {
      ...target,
      id: createId('clip'),
      trimStart: splitPoint,
      trimEnd: target.trimEnd,
      peaks: [...target.peaks],
      effects: target.effects ? { ...target.effects } : undefined,
      createdAt: Date.now(),
      gapBefore: undefined,
    };

    // Share decoded buffer in cache so playback is instant
    const existingBuf = playerRef.current?.getCache().get(target.id);
    if (existingBuf) {
      playerRef.current?.cacheBuffer(rightClip.id, existingBuf);
    }

    const nextClips = [...clips];
    nextClips.splice(clipIndex, 1, leftClip, rightClip);

    const savedProject = await saveMultipleClipsAndProject(
      project,
      [leftClip, rightClip],
      nextClips,
    );
    setClips(nextClips);
    setProject(savedProject);
    setSelectedClipId(rightClip.id);
    setMusicSelected(false);
    void refreshProjectList();
    showToast('Abschnitt geteilt');
  }, [splitTarget, project, isRecording, clips, refreshProjectList, showToast]);

  // Start / Stop recording (mutex-protected, instant 0ms Stop UI, & queues ultra-fast Stop->Start taps!)
  const handleToggleRecord = useCallback(async () => {
    if (isProcessingClip || !projectRef.current) return;

    // If user taps Record again while previous clip's stop() is still flushing (~100ms),
    // queue the next take instead of dropping their tap!
    if (recordMutexRef.current) {
      if (stoppingInProgressRef.current) {
        pendingStartAfterStopRef.current = true;
      }
      return;
    }

    setErrorBanner(null);
    const recorder = recorderRef.current;
    if (!recorder) return;

    const startFreshTake = async () => {
      const currentProj = projectRef.current;
      if (!currentProj) return;
      playerRef.current?.stop();
      playerRef.current?.cancelPrewarm();
      setLastRemovedClip(null);
      setMusicSelected(false);
      timelineRef.current?.resetLiveRecording();
      triggerHaptic(16);

      // If user scrolled right past the last clip into empty space, preserve that exact pause before the new clip!
      const rawGap =
        !replacingClipIdRef.current &&
        clipsRef.current.length > 0 &&
        livePlayheadRef.current > savedTotalDurationRef.current + 0.15
          ? Math.min(15, Number((livePlayheadRef.current - savedTotalDurationRef.current).toFixed(2)))
          : 0;
      pendingGapBeforeRef.current = rawGap;
      setPendingGapBefore(rawGap);

      // Show "Startet …" spinner only if cold mic startup takes > 70ms (warm mic starts in < 2ms!)
      let startSpinnerTimer: number | null = null;
      if (!recorder.hasWarmStream) {
        startSpinnerTimer = window.setTimeout(() => {
          setIsStartingRecord(true);
        }, 70);
      }

      try {
        await recorder.start({
          noiseSuppression: currentProj.audioSettings.noiseReduction,
        });
        if (startSpinnerTimer !== null) window.clearTimeout(startSpinnerTimer);
        setIsStartingRecord(false);
        recordingStartedAtMsRef.current = performance.now();
        setIsRecording(true);
        void wakeLockRef.current?.acquire();
      } catch (err) {
        if (startSpinnerTimer !== null) window.clearTimeout(startSpinnerTimer);
        setIsStartingRecord(false);
        pendingGapBeforeRef.current = 0;
        setPendingGapBefore(0);
        recordingStartedAtMsRef.current = null;
        setIsRecording(false);
        void wakeLockRef.current?.release();
        setErrorBanner(translateMicError(err));
      }
    };

    recordMutexRef.current = true;
    try {
      if (recorder.isRecording) {
        stoppingInProgressRef.current = true;
        pendingStartAfterStopRef.current = false;
        // Update Stop UI in 0ms immediately on finger tap!
        setIsRecording(false);
        triggerHaptic(10);
        try {
          const result = await recorder.stop();
          void wakeLockRef.current?.release();
          await finalizeRecordingResult(result, replacingClipIdRef.current);
        } catch (err) {
          void wakeLockRef.current?.release();
          setErrorBanner(translateMicError(err));
        } finally {
          stoppingInProgressRef.current = false;
        }

        // If user already tapped Record for the next sentence while stop() was flushing, start right away!
        if (pendingStartAfterStopRef.current) {
          pendingStartAfterStopRef.current = false;
          await startFreshTake();
        }
        return;
      }

      await startFreshTake();
    } finally {
      recordMutexRef.current = false;
    }
  }, [isProcessingClip, finalizeRecordingResult]);

  // Hybrid Tap-OR-Hold Record Button (ZERO accidental instant-stops!):
  // Hold-to-Stop ONLY triggers if you deliberately hold for >= 750ms of ACTUAL recording time
  // (measured AFTER getUserMedia finishes, never before!).
  // Also suppresses ALL trailing synthetic browser `click` events after ANY pointerdown/pointerup!
  const handleRecordPointerDown = useCallback(() => {
    lastPointerActivityAtRef.current = performance.now();
    if (isProcessingClip || !projectRef.current) return;

    if (recordMutexRef.current) {
      if (stoppingInProgressRef.current) {
        pendingStartAfterStopRef.current = true;
        pressStartedRecordingRef.current = true;
      }
      return;
    }

    if (recorderRef.current?.isRecording) {
      recordingStartedAtMsRef.current = null;
      pressStartedRecordingRef.current = false;
      void handleToggleRecord();
      return;
    }

    recordingStartedAtMsRef.current = null;
    pressStartedRecordingRef.current = true;
    void handleToggleRecord();
  }, [isProcessingClip, handleToggleRecord]);

  const handleRecordPointerUp = useCallback(() => {
    lastPointerActivityAtRef.current = performance.now();
    if (!pressStartedRecordingRef.current) return;
    pressStartedRecordingRef.current = false;

    const startedAt = recordingStartedAtMsRef.current;
    if (startedAt !== null && recorderRef.current?.isRecording) {
      const actualRecordedMs = performance.now() - startedAt;
      if (actualRecordedMs >= 750) {
        void handleToggleRecord();
      }
    }
  }, [handleToggleRecord]);

  const handleRecordPointerCancel = useCallback(() => {
    lastPointerActivityAtRef.current = performance.now();
    pressStartedRecordingRef.current = false;
  }, []);

  const handleRecordClick = useCallback(() => {
    // Only allow keyboard (Enter/Space) or programmatic clicks without a preceding pointer event.
    // Pointer interactions (touch/mouse) are handled exclusively by pointerdown/pointerup so
    // releasing a finger after 600ms+ can NEVER trigger a spurious stop click!
    if (performance.now() - lastPointerActivityAtRef.current < 800) {
      return;
    }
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
    const nextTotal = nextClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
    livePlayheadRef.current = nextTotal;
    setPlayheadTime(nextTotal);
    void refreshProjectList();
    showToast('Abschnitt wiederhergestellt', 2000);
  }, [lastRemovedClip, project, isRecording, clips, refreshProjectList, showToast]);

  // 1-Click Undo Last Clip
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
    const nextTotal = remaining.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
    livePlayheadRef.current = nextTotal;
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
        const startAt =
          livePlayheadRef.current >= savedTotalDuration - 0.12 ? 0 : livePlayheadRef.current;
        void playerRef.current?.playTimeline(clips, startAt, nextSettings, musicRef.current);
      } else if (clips.length > 0) {
        showToast(`Klang: ${VOICE_PRESET_INFO[preset].label}`, 1600);
      }
    },
    [project, handleUpdateProject, isPlaying, clips, savedTotalDuration, showToast],
  );

  const handleToggleQuickAudio = useCallback(
    (key: 'noiseReduction' | 'normalizeLoudness' | 'trimSilence') => {
      if (!project) return;
      const nextVal = !project.audioSettings[key];
      const nextSettings = { ...project.audioSettings, [key]: nextVal };
      handleUpdateProject({ audioSettings: nextSettings });
      if (isPlaying && clips.length > 0 && (key === 'noiseReduction' || key === 'normalizeLoudness')) {
        const startAt =
          livePlayheadRef.current >= savedTotalDuration - 0.12 ? 0 : livePlayheadRef.current;
        void playerRef.current?.playTimeline(clips, startAt, nextSettings, musicRef.current);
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
    [project, handleUpdateProject, isPlaying, clips, savedTotalDuration, showToast],
  );

  const handleUpdateFineTune = useCallback(
    (patch: Partial<Pick<AudioEnhancementSettings, 'warmth' | 'clarity' | 'voiceVolume' | 'echo'>>) => {
      if (!project) return;
      const nextSettings = { ...project.audioSettings, ...patch };
      handleUpdateProject({ audioSettings: nextSettings });
      if (playerRef.current?.isPlaying && clipsRef.current.length > 0) {
        if (liveReplayTimerRef.current !== null) window.clearTimeout(liveReplayTimerRef.current);
        liveReplayTimerRef.current = window.setTimeout(() => {
          const startAt =
            livePlayheadRef.current >= savedTotalDurationRef.current - 0.12
              ? 0
              : livePlayheadRef.current;
          void playerRef.current?.playTimeline(
            clipsRef.current,
            startAt,
            nextSettings,
            musicRef.current,
          );
        }, 180);
      }
    },
    [project, handleUpdateProject],
  );

  // Play / Stop 2-Track Timeline (Voice + Music) starting at the white playhead line!
  const handleTogglePlayAll = useCallback(async () => {
    if (isRecording || isPreparingPlay || clips.length === 0) return;
    setErrorBanner(null);

    const player = playerRef.current;
    if (!player) return;

    if (isPlaying) {
      player.stop();
      return;
    }

    // Release warm mic stream right when user taps Play so iOS switches immediately
    // to 100% loud bottom-speaker playback (AVPlayer)!
    recorderRef.current?.releaseStream(true);

    setIsPreparingPlay(true);
    try {
      const startAt = playheadTime >= savedTotalDuration - 0.12 ? 0 : Math.max(0, playheadTime);
      await player.playTimeline(clips, startAt, project?.audioSettings, music);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Wiedergabe fehlgeschlagen: ${err.message}`
          : 'Wiedergabe fehlgeschlagen.',
      );
    } finally {
      setIsPreparingPlay(false);
    }
  }, [
    isRecording,
    isPreparingPlay,
    clips,
    isPlaying,
    playheadTime,
    savedTotalDuration,
    project?.audioSettings,
    music,
  ]);

  const handlePlaySelectedClip = useCallback(async () => {
    if (!selectedClip || isRecording) return;
    const player = playerRef.current;
    if (!player) return;

    recorderRef.current?.releaseStream(true);

    let clipStart = 0;
    for (let i = 0; i < selectedClipIndex; i++) {
      clipStart += getClipTimelineSpan(clips[i]);
    }
    clipStart += getClipGapBefore(selectedClip);

    try {
      await player.playSingleClip(selectedClip, clipStart, project?.audioSettings);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Wiedergabe fehlgeschlagen: ${err.message}`
          : 'Wiedergabe fehlgeschlagen.',
      );
    }
  }, [selectedClip, selectedClipIndex, clips, isRecording, project?.audioSettings]);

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
    const nextTotal = remaining.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
    const clamped = Math.min(playheadTime, nextTotal);
    livePlayheadRef.current = clamped;
    setPlayheadTime(clamped);
    void refreshProjectList();
    showToast('Abschnitt gelöscht', 5000, true);
  }, [
    selectedClip,
    selectedClipIndex,
    project,
    isRecording,
    clips,
    replacingClipId,
    playheadTime,
    refreshProjectList,
    showToast,
  ]);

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
      const nextTotal = nextClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
      setClips(nextClips);
      if (livePlayheadRef.current > nextTotal) {
        livePlayheadRef.current = nextTotal;
        setPlayheadTime(nextTotal);
      }

      await saveClip(updatedClip);
      const updatedProject = await saveProject({
        ...project,
        totalDuration: nextTotal,
      });
      setProject(updatedProject);
      void refreshProjectList();
    },
    [selectedClip, project, clips, refreshProjectList],
  );

  const handleUpdateSelectedClipGap = useCallback(
    async (gapSeconds: number) => {
      if (!selectedClip || !project) return;
      playerRef.current?.stop();

      const cleanGap = gapSeconds > 0.05 ? Number(gapSeconds.toFixed(2)) : undefined;
      const updatedClip: AudioClip = {
        ...selectedClip,
        gapBefore: cleanGap,
      };
      const nextClips = clips.map((c) => (c.id === updatedClip.id ? updatedClip : c));
      const nextTotal = nextClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
      setClips(nextClips);
      await saveClip(updatedClip);
      const updatedProject = await saveProject({
        ...project,
        totalDuration: nextTotal,
      });
      setProject(updatedProject);
      void refreshProjectList();
    },
    [selectedClip, project, clips, refreshProjectList],
  );

  const handleUpdateSelectedClipEffects = useCallback(
    async (effects: ClipAudioEffects | undefined) => {
      if (!selectedClip || !project) return;
      playerRef.current?.stop();

      const updatedClip: AudioClip = {
        ...selectedClip,
        effects,
      };
      const nextClips = clips.map((c) => (c.id === updatedClip.id ? updatedClip : c));
      const nextTotal = nextClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
      setClips(nextClips);
      await saveClip(updatedClip);
      const updatedProject = await saveProject({
        ...project,
        totalDuration: nextTotal,
      });
      setProject(updatedProject);
      void refreshProjectList();
    },
    [selectedClip, project, clips, refreshProjectList],
  );

  const handleDuplicateSelectedClip = useCallback(async () => {
    if (!selectedClip || !project || isRecording || selectedClipIndex < 0) return;
    playerRef.current?.stop();
    triggerHaptic(12);

    const copyClip: AudioClip = {
      ...selectedClip,
      id: createId('clip'),
      createdAt: Date.now(),
      peaks: [...selectedClip.peaks],
      effects: selectedClip.effects ? { ...selectedClip.effects } : undefined,
      gapBefore: undefined,
    };

    const existingBuf = playerRef.current?.getCache().get(selectedClip.id);
    if (existingBuf) {
      playerRef.current?.cacheBuffer(copyClip.id, existingBuf);
    }

    const nextClips = [...clips];
    nextClips.splice(selectedClipIndex + 1, 0, copyClip);

    const savedProject = await saveClipAndUpdateProject(project, copyClip, nextClips);
    setClips(nextClips);
    setProject(savedProject);
    setSelectedClipId(copyClip.id);
    void refreshProjectList();
    showToast('Abschnitt kopiert');
  }, [selectedClip, selectedClipIndex, project, isRecording, clips, refreshProjectList, showToast]);

  // Project Management Handlers
  const openProjectById = useCallback(async (projectId: string) => {
    playerRef.current?.stop();
    recorderRef.current?.releaseStream();
    const target = await getProject(projectId);
    if (!target) return;
    const [loadedClips, loadedMusic] = await Promise.all([
      getProjectClips(target),
      getProjectMusic(target.id),
    ]);
    playerRef.current?.clearCache();
    setProject(target);
    setClips(loadedClips);
    setMusic(loadedMusic);
    setSelectedClipId(null);
    setMusicSelected(false);
    setReplacingClipId(null);
    setLastProjectId(target.id);
    const total = loadedClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
    livePlayheadRef.current = total;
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
        playerRef.current?.stop();
        playerRef.current?.clearCache();
        setSelectedClipId(null);
        setMusicSelected(false);
        setReplacingClipId(null);
        if (remaining.length > 0) {
          const next = remaining[0];
          const [nextClips, nextMusic] = await Promise.all([
            getProjectClips(next),
            getProjectMusic(next.id),
          ]);
          setProject(next);
          setClips(nextClips);
          setMusic(nextMusic);
          setLastProjectId(next.id);
          const nextTotal = nextClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
          livePlayheadRef.current = nextTotal;
          setPlayheadTime(nextTotal);
        } else {
          const fresh = createDefaultProject('Neues Voiceover');
          await saveProject(fresh);
          setProject(fresh);
          setClips([]);
          setMusic(null);
          setProjects([fresh]);
          setLastProjectId(fresh.id);
          livePlayheadRef.current = 0;
          setPlayheadTime(0);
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
    project.targetDuration !== null ? savedTotalDuration - project.targetDuration : null;
  const isOverTarget = targetDiff !== null && targetDiff > 0.5;
  const isNearTarget =
    targetDiff !== null && targetDiff >= -2 && targetDiff <= 0.5 && savedTotalDuration > 0;

  return (
    <div className="safe-top safe-bottom mx-auto flex h-full w-full max-w-lg flex-col justify-between px-4">
      {/* Hidden native file inputs for iPhone Audio Import & Music Import */}
      <input
        ref={importVoiceInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.webm"
        data-testid="import-voice-input"
        className="hidden"
        onChange={(e) => void handleImportVoiceFile(e.target.files?.[0])}
      />
      <input
        ref={importMusicInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.webm"
        data-testid="import-music-input"
        className="hidden"
        onChange={(e) => void handleImportMusicFile(e.target.files?.[0])}
      />

      {/* Top Bar */}
      <header className="flex items-center justify-between py-1.5">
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

        <div className="flex items-center gap-1">
          {/* Import Audio Clip Button */}
          <button
            type="button"
            data-testid="import-audio-btn"
            disabled={isRecording || isProcessingClip}
            onClick={() => importVoiceInputRef.current?.click()}
            aria-label="Audio importieren"
            title="Audiodatei als Clip importieren"
            className="flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium transition-opacity disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-secondary)',
            }}
          >
            <Upload size={14} />
            <span>Import</span>
          </button>

          {!project.teleprompterVisible && (
            <button
              type="button"
              onClick={() => handleUpdateProject({ teleprompterVisible: true })}
              aria-label="Teleprompter einblenden"
              title="Teleprompter einblenden"
              className="flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-medium transition-colors"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
              }}
            >
              <FileText size={15} />
              <span>Text</span>
            </button>
          )}

          <button
            type="button"
            data-testid="open-settings-btn"
            onClick={() => setShowSettings(true)}
            disabled={isRecording}
            aria-label="Einstellungen öffnen"
            className="flex h-9 w-9 items-center justify-center rounded-xl transition-opacity disabled:opacity-40"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Settings size={20} />
          </button>
        </div>
      </header>

      {/* Main Content Stack */}
      <main className="flex flex-1 flex-col justify-between gap-2 overflow-y-auto py-0.5">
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
            className="flex items-start justify-between gap-2 rounded-2xl border px-3.5 py-2 text-xs"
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

        {/* Center Duration Timer + Red Clear-All Trash Button on the right */}
        <section className="relative my-auto flex w-full flex-col items-center py-0.5 text-center">
          {(clips.length > 0 || music !== null) && !isRecording && (
            <button
              type="button"
              data-testid="clear-all-btn"
              onClick={() => setShowClearAllConfirm(true)}
              disabled={isProcessingClip}
              aria-label="Alle Aufnahmen löschen"
              title="Alle Audios auf einmal löschen"
              className="absolute top-1/2 right-0 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border transition-transform active:scale-90 disabled:opacity-40"
              style={{
                backgroundColor: 'rgba(240, 50, 75, 0.14)',
                borderColor: 'rgba(240, 50, 75, 0.38)',
                color: 'var(--accent-red)',
              }}
            >
              <Trash2 size={18} />
            </button>
          )}

          <div
            ref={timerElRef}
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
            className="mt-0.5 flex flex-wrap items-center justify-center gap-1.5 text-xs font-medium tabular-nums"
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

          {project.targetDuration !== null && project.targetDuration > 0 && (
            <div
              className="mt-1.5 h-1 w-36 overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${Math.min(100, (savedTotalDuration / project.targetDuration) * 100)}%`,
                  backgroundColor: isOverTarget
                    ? 'var(--accent-red)'
                    : 'var(--clip-teal-border)',
                }}
              />
            </div>
          )}

          {/* Optional Microphone Level Meter (updated directly via ref at 60fps) */}
          {project.audioSettings.showMicLevel && (
            <div className="mt-2 flex items-center gap-2">
              <span
                className="text-[10px] uppercase tracking-wider"
                style={{ color: 'var(--text-muted)' }}
              >
                Pegel
              </span>
              <div
                className="h-1.5 w-32 overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <div
                  ref={micMeterBarRef}
                  className="h-full rounded-full"
                  style={{ width: '0%', backgroundColor: 'var(--clip-teal-border)' }}
                />
              </div>
            </div>
          )}
        </section>

        {/* 2-Track 60fps CapCut-Style Audio Timeline (Voice + Music) */}
        <section aria-label="Audio-Timeline" className="w-full">
          <AudioTimeline
            ref={timelineRef}
            clips={clips}
            music={music}
            selectedClipId={selectedClipId}
            musicSelected={musicSelected}
            replacingClipId={replacingClipId}
            isRecording={isRecording}
            pendingGapBefore={pendingGapBefore}
            playheadTime={playheadTime}
            isPlaying={isPlaying}
            targetDuration={project.targetDuration}
            canSplitAtPlayhead={Boolean(splitTarget)}
            onSelectClip={(id) => {
              setSelectedClipId(id);
              if (id) setMusicSelected(false);
              if (id !== replacingClipId) setReplacingClipId(null);
            }}
            onSelectMusic={() => {
              setSelectedClipId(null);
              setReplacingClipId(null);
              setMusicSelected((v) => !v);
            }}
            onAddMusicClick={() => importMusicInputRef.current?.click()}
            onSplitAtPlayhead={() => void handleSplitAtPlayhead()}
            onSeek={(sec) => {
              livePlayheadRef.current = sec;
              setPlayheadTime(sec);
            }}
            onUserScrubStart={() => {
              playerRef.current?.stop();
            }}
          />
        </section>

        {/* Contextual Panel: Music Controls OR Clip Action Bar OR Direct Main-Screen Quick-Sound Bar */}
        {musicSelected && music && !isRecording ? (
          <MusicControlsBar
            music={music}
            onUpdateMusic={handleUpdateMusic}
            onReplaceMusic={() => importMusicInputRef.current?.click()}
            onRemoveMusic={() => void handleRemoveMusic()}
            onClose={() => setMusicSelected(false)}
          />
        ) : selectedClip && !isRecording ? (
          <ClipActionBar
            clip={selectedClip}
            clipIndex={selectedClipIndex}
            totalClips={clips.length}
            isPlaying={isPlaying}
            isReplacingArmed={replacingClipId === selectedClip.id}
            projectEcho={project.audioSettings.echo ?? 0}
            onPlaySolo={() => void handlePlaySelectedClip()}
            onStopPlay={() => playerRef.current?.stop()}
            onToggleReplace={() =>
              setReplacingClipId((prev) => (prev === selectedClip.id ? null : selectedClip.id))
            }
            onDuplicate={() => void handleDuplicateSelectedClip()}
            onMoveLeft={() => void handleMoveSelectedClip(-1)}
            onMoveRight={() => void handleMoveSelectedClip(1)}
            onUpdateTrim={(start, end) => void handleTrimSelectedClip(start, end)}
            onUpdateGapBefore={(gap) => void handleUpdateSelectedClipGap(gap)}
            onUpdateEffects={(fx) => void handleUpdateSelectedClipEffects(fx)}
            onDelete={() => void handleDeleteSelectedClip()}
            onClose={() => {
              setSelectedClipId(null);
              setReplacingClipId(null);
            }}
          />
        ) : (
          <QuickSoundBar
            settings={project.audioSettings}
            disabled={isRecording}
            onSelectPreset={handleSelectQuickPreset}
            onToggleSetting={handleToggleQuickAudio}
            onUpdateFineTune={handleUpdateFineTune}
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
      <footer className="mt-1.5 space-y-3 pt-1">
        <div className="grid grid-cols-3 items-center">
          {/* Undo Last Clip */}
          <div className="flex justify-center">
            <button
              type="button"
              data-testid="undo-btn"
              onClick={() => void handleUndoLastClip()}
              disabled={isRecording || isProcessingClip || clips.length === 0}
              className="flex min-w-[76px] flex-col items-center gap-1 rounded-2xl py-1.5 transition-opacity active:scale-95 disabled:opacity-30"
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
          <div className="flex flex-col items-center gap-1">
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
                className="relative flex h-[74px] w-[74px] select-none items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95 disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent-red)',
                  WebkitTouchCallout: 'none',
                  boxShadow: isRecording
                    ? '0 0 28px rgba(240, 50, 75, 0.55)'
                    : '0 8px 24px rgba(240, 50, 75, 0.35)',
                }}
              >
                {isStartingRecord ? (
                  <Loader2 size={28} className="animate-spin" />
                ) : isRecording ? (
                  <Square size={26} fill="currentColor" className="rounded-xs" />
                ) : (
                  <Mic size={30} />
                )}
              </button>
            </div>
            <span
              className="text-xs font-semibold"
              style={{
                color: isRecording || isStartingRecord ? 'var(--accent-red)' : 'var(--text-secondary)',
              }}
            >
              {isStartingRecord
                ? 'Startet …'
                : isRecording
                  ? 'Stopp'
                  : replacingClipId
                    ? 'Ersetzen'
                    : 'Aufnehmen'}
            </span>
          </div>

          {/* Play / Stop All */}
          <div className="flex justify-center">
            <button
              type="button"
              data-testid="play-btn"
              onClick={() => void handleTogglePlayAll()}
              disabled={isRecording || isProcessingClip || isPreparingPlay || clips.length === 0}
              className="flex min-w-[76px] flex-col items-center gap-1 rounded-2xl py-1.5 transition-opacity active:scale-95 disabled:opacity-30"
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
            recorderRef.current?.releaseStream(true);
            setShowExport(true);
          }}
          disabled={isRecording || isProcessingClip || clips.length === 0}
          className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl text-[15px] font-semibold shadow-sm transition-all active:scale-[0.99] disabled:opacity-35"
          style={{
            backgroundColor: 'var(--cta-bg)',
            color: 'var(--cta-text)',
          }}
        >
          <Download size={19} />
          <span>Audio / MP4 exportieren</span>
        </button>
      </footer>

      {/* Bottom Sheets */}
      {showExport && (
        <ExportSheet
          project={project}
          clips={clips}
          music={music}
          totalDuration={savedTotalDuration}
          bufferCache={playerRef.current?.getCache() ?? new Map()}
          capabilities={capabilities}
          defaultFormat={defaultExportFormat}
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
          defaultExportFormat={defaultExportFormat}
          onChangeDefaultExportFormat={(fmt) => {
            setDefaultExportFormat(fmt);
            try {
              localStorage.setItem(DEFAULT_EXPORT_FORMAT_KEY, fmt);
            } catch {
              // ignore
            }
          }}
          onToggleTestPlay={() => void handleTogglePlayAll()}
          onChangeTheme={setTheme}
          onUpdateProject={handleUpdateProject}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Safe Confirmation Dialog for Clear All Audio */}
      {showClearAllConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowClearAllConfirm(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Alle Aufnahmen löschen"
            className="animate-sheet-up w-full max-w-xs rounded-3xl border p-5 text-center shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div
              className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full"
              style={{
                backgroundColor: 'rgba(240, 50, 75, 0.15)',
                color: 'var(--accent-red)',
              }}
            >
              <Trash2 size={22} />
            </div>
            <h2 className="m-0 text-base font-bold">Alle Audios löschen?</h2>
            <p className="m-0 mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {clips.length} {clips.length === 1 ? 'Audioabschnitt' : 'Audioabschnitte'}
              {music ? ' und die Musik-Spur' : ''} werden komplett entfernt. Dein Sprechertext bleibt erhalten.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowClearAllConfirm(false)}
                className="h-11 rounded-2xl text-sm font-medium"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                Abbrechen
              </button>
              <button
                type="button"
                data-testid="confirm-clear-all-btn"
                onClick={() => void handleClearAllAudio()}
                className="h-11 rounded-2xl text-sm font-semibold text-white"
                style={{ backgroundColor: 'var(--accent-red)' }}
              >
                Alle löschen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
