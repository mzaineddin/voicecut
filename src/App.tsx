import { recordEdit, refineSource, travel, withAudio, type Snapshot } from './history';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Settings,
  Undo2,
  Redo2,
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
  type ExportFormat,
  type Folder,
  type Project,
  type ThemeMode,
  type TimelineBookmark,
  type VoicePreset,
} from './types';
import {
  loadHistory,
  saveEdit,
  type EditorData,
  createDefaultProject,
  createFolder,
  deleteFolder,
  deleteMultipleProjects,
  deleteProject,
  duplicateProject,
  ensureInitialProject,
  getProject,
  getProjectClips,
  getProjectMusic,
  getSessionProjectId,
  listFolders,
  listProjects,
  moveProjectsToFolder,
  renameFolder,
  renameProject,
  saveProject,
  saveProjectWithClips,
  setLastProjectId,
} from './storage/db';
import { detectBrowserCapabilities } from './audio/capabilities';
import { decodeBlobToAudioBuffer, extractWaveformPeaks } from './audio/processor';
import { mergeClipsToPCM, sliceTimelineWindow } from './audio/render';
import {
  downloadAudioFile,
  encodeMp3Blob,
  exportLongTimelineStreaming,
  exportPCMToFormat,
  shareMultipleAudioFiles,
  type ExportResult,
} from './audio/exporter';
import { translateMicError, VoiceRecorder, type RecordingResult } from './audio/recorder';
import { TimelinePlayer } from './audio/player';
import {
  createId,
  deriveTitleFromScript,
  formatTimeCentis,
  formatTimeShort,
  isDefaultProjectName,
} from './utils/format';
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
  loadStartFreshOnLaunch,
  SettingsSheet,
  START_FRESH_ON_LAUNCH_KEY,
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
  const [startFreshOnLaunch, setStartFreshOnLaunch] = useState<boolean>(loadStartFreshOnLaunch);
  // Start in the main menu on fresh app launch; stay in the open editor on same-session reload!
  const [view, setView] = useState<'recorder' | 'projects'>(() =>
    getSessionProjectId() ? 'recorder' : 'projects',
  );
  const [isLoading, setIsLoading] = useState(true);

  const [projects, setProjects] = useState<Project[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [menuBusyMessage, setMenuBusyMessage] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorData | null>(null);
  const project = editor?.project;
  const clips = editor?.clips ?? [];
  const music = editor?.music ?? null;

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [musicSelected, setMusicSelected] = useState(false);
  const [replacingClipId, setReplacingClipId] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordBusy, setRecordBusy] = useState(false);
  const [isStartingRecord, setIsStartingRecord] = useState(false);
  const [pendingGapBefore, setPendingGapBefore] = useState(0);
  const [isProcessingClip, setIsProcessingClip] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isPreparingPlay, setIsPreparingPlay] = useState(false);
  const [playheadTime, setPlayheadTime] = useState(0);

  const [showExport, setShowExport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showClearAllConfirm, setShowClearAllConfirm] = useState(false);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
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

  replacingClipIdRef.current = replacingClipId;

  const showToast = useCallback((msg: string, durationMs = 2600) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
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
    const [all, allFolders] = await Promise.all([listProjects(), listFolders()]);
    setProjects(all);
    setFolders(allFolders);
  }, []);

  const savedTotalDuration = useMemo(
    () => clips.reduce((sum, clip) => sum + getClipTimelineSpan(clip), 0),
    [clips],
  );


  const current = useRef<EditorData | null>(null);
  const persisted = useRef<EditorData | null>(null);
  const writes = useRef(Promise.resolve());
  const selection = useRef({ selectedClipId, musicSelected });
  selection.current = { selectedClipId, musicSelected };
  const drag = useRef<'idle' | 'start' | 'editing'>('idle');

  const flush = useCallback(() => {
    if (projectSaveTimerRef.current !== null) window.clearTimeout(projectSaveTimerRef.current);
    projectSaveTimerRef.current = null;
    const next = current.current;
    if (!next) return writes.current;
    writes.current = writes.current.catch(() => {}).then(async () => {
      const previous = persisted.current;
      if (!previous || previous === next || previous.project.id !== next.project.id) return;
      await saveEdit(previous, next);
      persisted.current = next;
    });
    writes.current.catch(() => setErrorBanner(
      'Speichern fehlgeschlagen. Bitte Speicherplatz prüfen und das Audio vor dem Schließen exportieren.',
    ));
    return writes.current;
  }, []);

  const publish = useCallback((data: EditorData, mode: 'load' | 'edit' | 'defer') => {
    current.current = data;
    projectRef.current = data.project;
    clipsRef.current = data.clips;
    musicRef.current = data.music;
    savedTotalDurationRef.current = data.project.totalDuration;
    setEditor(data);
    if (mode === 'load') {
      persisted.current = data;
      drag.current = 'idle';
    } else if (mode === 'defer') {
      if (projectSaveTimerRef.current !== null) window.clearTimeout(projectSaveTimerRef.current);
      projectSaveTimerRef.current = window.setTimeout(() => void flush(), 180);
    } else {
      void flush();
    }
  }, [flush]);

  useEffect(() => {
    const start = (e: PointerEvent) => {
      const targetEl = e.target instanceof Element ? e.target : null;
      const isSliderDrag =
        (e.target instanceof HTMLInputElement && e.target.type === 'range') ||
        Boolean(targetEl?.closest('[data-drag-coalesce="true"]'));
      drag.current = isSliderDrag ? 'start' : 'idle';
    };
    const finish = () => {
      if (drag.current === 'editing') void flush();
      drag.current = 'idle';
    };
    const savePending = () => {
      if (projectSaveTimerRef.current !== null) void flush();
    };
    window.addEventListener('pointerdown', start, true);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('pagehide', savePending);
    document.addEventListener('visibilitychange', savePending);
    return () => {
      window.removeEventListener('pointerdown', start, true);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('pagehide', savePending);
      document.removeEventListener('visibilitychange', savePending);
      savePending();
    };
  }, [flush]);

  const snapshot = useCallback((data: EditorData): Snapshot => ({
    ...selection.current, clips: data.clips, music: data.music,
    audioSettings: data.project.audioSettings, position: livePlayheadRef.current,
  }), []);

  const seek = useCallback((time: number) => {
    livePlayheadRef.current = time;
    setPlayheadTime(time);
  }, []);

  const stopPlayback = useCallback(() => {
    if (liveReplayTimerRef.current !== null) window.clearTimeout(liveReplayTimerRef.current);
    playerRef.current?.stop();
  }, []);

  const edit = useCallback((patch: Partial<Pick<Snapshot, 'clips' | 'music' | 'audioSettings'>>,
    options: { end?: boolean; preview?: boolean } = {}) => {
    const data = current.current;
    if (!data) return;
    const before = snapshot(data);
    const history = drag.current === 'editing' ? data.history : recordEdit(data.history, before);
    if (drag.current === 'start') drag.current = 'editing';
    const next = withAudio(data, { ...before, ...patch }, history);
    const refreshPlayback = options.preview && playerRef.current?.isPlayingOrLoading;
    if (refreshPlayback) {
      if (liveReplayTimerRef.current !== null) window.clearTimeout(liveReplayTimerRef.current);
      liveReplayTimerRef.current = window.setTimeout(() => {
        const player = playerRef.current;
        const latest = current.current;
        if (!player?.isPlayingOrLoading || !latest || latest.project.id !== data.project.id) return;
        void player.playTimeline(latest.clips, livePlayheadRef.current,
          latest.project.audioSettings, latest.music).catch(() => setErrorBanner('Wiedergabe fehlgeschlagen.'));
      }, 160);
    } else {
      stopPlayback();
    }
    publish(next, drag.current === 'editing' ? 'defer' : 'edit');
    if (patch.clips) {
      const total = next.project.totalDuration;
      seek(options.end ? total : Math.min(before.position, total));
    }
  }, [publish, seek, snapshot, stopPlayback]);

  const historyBlocked = recordBusy || isRecording || isStartingRecord || isProcessingClip || isLoading ||
    view !== 'recorder' || showClearAllConfirm || showExport;
  const handleHistory = useCallback((redo: boolean) => {
    const data = current.current;
    if (!data || historyBlocked || recordMutexRef.current || recorderRef.current?.isRecording) return;
    const step = travel(data.history, snapshot(data), redo);
    if (!step) return;
    stopPlayback();
    drag.current = 'idle';
    const { target, history } = step;
    const next = withAudio(data, {
      ...target,
      audioSettings: { ...target.audioSettings, showMicLevel: data.project.audioSettings.showMicLevel },
    }, history);
    publish(next, 'edit');
    setReplacingClipId(null);
    setSelectedClipId(target.selectedClipId);
    setMusicSelected(target.musicSelected);
    seek(target.position);
    triggerHaptic(10);
    showToast(redo ? 'Wiederholt' : 'Rückgängig gemacht', 1000);
  }, [historyBlocked, publish, seek, showToast, snapshot, stopPlayback]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const el = event.target;
      if (el instanceof HTMLElement && (el.isContentEditable || el.closest('textarea, select, [role="textbox"], input:not([type="range"])'))) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      handleHistory(key === 'y' || event.shiftKey);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [handleHistory]);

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

      edit({ clips: nextClips }, { end: true });
      replacingClipIdRef.current = null;
      if (replaceTargetId) showToast('Abschnitt ersetzt');

      // 3. Silently decode exact sample duration & high-res peaks in background (never blocks next take!)
      void (async () => {
        try {
          const ctx = await playerRef.current?.ensureContext();
          const decodedBuffer = await decodeBlobToAudioBuffer(result.blob, ctx);
          if (!decodedBuffer || !Number.isFinite(decodedBuffer.duration) || decodedBuffer.duration <= 0) {
            return;
          }
          const data = current.current;
          if (!data || data.project.id !== currentProject.id) return;
          const refined = refineSource(data, result.blob, decodedBuffer.duration, extractWaveformPeaks(decodedBuffer));
          if (data === refined) return;
          if (refined.clips.some(c => c.id === newClip.id)) playerRef.current?.cacheBuffer(newClip.id, decodedBuffer);
          publish(refined, 'edit');
          if (!recorderRef.current?.isRecording && !playerRef.current?.isPlaying &&
              Math.abs(livePlayheadRef.current - data.project.totalDuration) < 0.01) {
            seek(refined.project.totalDuration);
          }
        } catch {
          // Keep approxDuration and livePeaks gracefully
        }
      })();
    },
    [edit, publish, seek, showToast],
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

    let lastTimerPaintAt = 0;
    const player = new TimelinePlayer({
      onTimeUpdate: (t) => {
        // Direct 60fps DOM scroll & throttled (~20fps) timer text update — ZERO React state re-renders!
        livePlayheadRef.current = t;
        timelineRef.current?.syncPlayheadPosition(t);
        const now = performance.now();
        if (timerElRef.current && now - lastTimerPaintAt >= 50) {
          lastTimerPaintAt = now;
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
        const [caps, initial, allProjects, allFolders] = await Promise.all([
          detectBrowserCapabilities(),
          ensureInitialProject({ startFreshOnNewSession: loadStartFreshOnLaunch() }),
          listProjects(),
          listFolders(),
        ]);
        const history = await loadHistory(initial.project.id, initial.clips, initial.music);
        if (!active) return;
        setCapabilities(caps);
        setProjects(allProjects.length > 0 ? allProjects : [initial.project]);
        setFolders(allFolders);
        publish({ ...initial, history }, 'load');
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
      void wakeLockRef.current?.release();
      recorder.dispose();
      player.dispose();
    };
  }, [finalizeRecordingResult, publish]);

  // Background prewarm of merged WAV mix -> makes tapping "Anhören" 0ms instant & 100% iOS gesture-safe!
  // Skipped automatically for long >3 min projects so editing/splitting 40-min recordings stays 0ms instant!
  useEffect(() => {
    if (isRecording || isLoading || isPlaying || isPreparingPlay || showExport || view !== 'recorder' || !project || clips.length === 0 || savedTotalDuration > 180) return;
    const timer = window.setTimeout(() => {
      if (recorderRef.current?.isRecording) return;
      void playerRef.current?.prewarmMix(clips, project.audioSettings, music);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [clips, project?.audioSettings, music, isRecording, isLoading, isPlaying, isPreparingPlay, showExport, view, savedTotalDuration]);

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

  const handleUpdateProject = useCallback((patch: Partial<Project>) => {
    const data = current.current;
    if (!data) return;
    if (patch.audioSettings) {
      const previous = data.project.audioSettings;
      const changed = (Object.keys(patch.audioSettings) as (keyof AudioEnhancementSettings)[])
        .filter(key => previous[key] !== patch.audioSettings![key]);
      if (!changed.length) return;
      if (changed.some(key => key !== 'showMicLevel')) {
        const settings = { ...patch.audioSettings };
        if (changed.includes('aiNoiseReduction') && settings.aiNoiseReduction) settings.noiseReduction = false;
        if (changed.includes('noiseReduction') && settings.noiseReduction) settings.aiNoiseReduction = false;
        if (changed.includes('voicePreset')) {
          if (settings.voicePreset === 'cinematic' && !settings.echo) settings.echo = 40;
          else if (previous.voicePreset === 'cinematic' && previous.echo === 40) settings.echo = 0;
        }
        edit({ audioSettings: settings }, { preview: true });
        return;
      }
    }
    const nextPatch: Partial<Project> = { ...patch };
    if (typeof patch.script === 'string') {
      const prevAuto = deriveTitleFromScript(data.project.script);
      const canAutoName =
        isDefaultProjectName(data.project.name) ||
        (prevAuto !== null && data.project.name === prevAuto);
      if (canAutoName) {
        const nextAuto = deriveTitleFromScript(patch.script);
        if (nextAuto) {
          nextPatch.name = nextAuto;
        }
      }
    }
    publish({ ...data, project: { ...data.project, ...nextPatch, updatedAt: Date.now() } }, 'defer');
  }, [edit, publish]);

  // Import one or multiple external audio/video files as clips on Spur 1!
  const handleImportVoiceFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || !project || isRecording) return;
      setErrorBanner(null);
      setIsProcessingClip(true);
      try {
        const ctx = await playerRef.current?.ensureContext();
        const addedClips: AudioClip[] = [];

        for (let idx = 0; idx < files.length; idx++) {
          const file = files[idx];
          const sizeMb = (file.size / (1024 * 1024)).toFixed(1).replace('.', ',');
          const prefix = files.length > 1 ? `(${idx + 1}/${files.length}) ` : '';
          setImportStatus(
            file.size > 8 * 1024 * 1024
              ? `${prefix}Lange Datei (${sizeMb} MB) wird dekodiert … Bitte kurz warten`
              : `${prefix}Audiodatei wird geladen …`,
          );

          const safeBlob = file.slice(0, file.size, file.type || 'audio/mp4');
          const decoded = await decodeBlobToAudioBuffer(safeBlob, ctx);
          const duration = decoded.duration;
          if (!Number.isFinite(duration) || duration <= 0.05) {
            continue;
          }
          const peaks = extractWaveformPeaks(decoded);
          const cleanLabel = file.name.replace(/\.[^.]+$/, '').slice(0, 32);

          const isVideoFile =
            file.type.startsWith('video/') || /\.(mp4|mov|m4v|3gp|webm)$/i.test(file.name);
          let storedBlob: Blob = safeBlob;
          let storedMime = file.type || 'audio/mp4';
          if (isVideoFile && file.size > 25 * 1024 * 1024) {
            try {
              setImportStatus(`${prefix}Audiospur wird aus Video extrahiert …`);
              const compactMp3 = await encodeMp3Blob(
                {
                  sampleRate: decoded.sampleRate,
                  channels: [decoded.getChannelData(0)],
                  length: decoded.length,
                  duration: decoded.duration,
                },
                128,
                (pct) => setImportStatus(`${prefix}Audiospur wird aus Video extrahiert … ${pct} %`),
              );
              if (compactMp3.size > 0 && compactMp3.size < safeBlob.size) {
                storedBlob = compactMp3;
                storedMime = 'audio/mpeg';
              }
            } catch {
              // Keep original blob if compaction fails
            }
          }

          const newClip: AudioClip = {
            id: createId('clip'),
            projectId: project.id,
            blob: storedBlob,
            mimeType: storedMime,
            duration,
            trimStart: 0,
            trimEnd: duration,
            peaks,
            createdAt: Date.now() + idx,
            label: cleanLabel,
          };

          playerRef.current?.cacheBuffer(newClip.id, decoded);
          addedClips.push(newClip);
        }

        if (addedClips.length === 0) {
          throw new Error('Die Audiodatei ist zu kurz oder beschädigt.');
        }
        if (project.id !== current.current?.project.id) return;
        edit({ clips: [...clipsRef.current, ...addedClips] }, { end: true });
        await flush().catch(() => {});
        showToast(
          addedClips.length === 1
            ? `Importiert: ${addedClips[0].label}`
            : `${addedClips.length} Dateien importiert`,
        );
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? `Import fehlgeschlagen: ${err.message}`
            : 'Audiodatei konnte nicht importiert werden.',
        );
      } finally {
        setImportStatus(null);
        setIsProcessingClip(false);
        if (importVoiceInputRef.current) importVoiceInputRef.current.value = '';
      }
    },
    [project, isRecording, edit, flush, showToast],
  );

  // Import Background Music Track on Spur 2!
  const handleImportMusicFile = useCallback(
    async (file: File | undefined) => {
      if (!file || !project || isRecording) return;
      setErrorBanner(null);
      setIsProcessingClip(true);
      setImportStatus('Musikdatei wird geladen …');
      try {
        playerRef.current?.stop();
        const safeBlob = file.slice(0, file.size, file.type || 'audio/mpeg');
        const ctx = await playerRef.current?.ensureContext();
        const decoded = await decodeBlobToAudioBuffer(safeBlob, ctx);
        const duration = decoded.duration;
        if (!Number.isFinite(duration) || duration <= 0.1) {
          throw new Error('Musikdatei konnte nicht gelesen werden.');
        }

        const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Hintergrundmusik';
        const track: BackgroundMusic = {
          id: createId('mus'),
          projectId: project.id,
          name: cleanName,
          blob: safeBlob,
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
        if (project.id !== current.current?.project.id) return;
        edit({ music: track });
        await flush().catch(() => {});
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
        setImportStatus(null);
        setIsProcessingClip(false);
        if (importMusicInputRef.current) importMusicInputRef.current.value = '';
      }
    },
    [project, isRecording, music, edit, flush, showToast],
  );

  const handleUpdateMusic = useCallback((patch: Partial<BackgroundMusic>) => {
    const track = musicRef.current;
    if (track) edit({ music: { ...track, ...patch } }, { preview: true });
  }, [edit]);

  const handleRemoveMusic = useCallback(async () => {
    if (!project || !music) return;
    playerRef.current?.stop();
    playerRef.current?.evictBuffer(music.id);
    edit({ music: null });
    setMusicSelected(false);
    showToast('Musik entfernt');
  }, [project, music, showToast, edit]);

  const handleClearAllAudio = useCallback(async () => {
    if (!project || isRecording) return;
    playerRef.current?.stop();
    playerRef.current?.clearCache();
    triggerHaptic([14, 40, 14]);
    edit({ clips: [], music: null });
    setSelectedClipId(null);
    setMusicSelected(false);
    setReplacingClipId(null);
    setShowClearAllConfirm(false);
    showToast('Alle Aufnahmen entfernt');
  }, [project, isRecording, edit, showToast]);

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

    edit({ clips: nextClips });
    setSelectedClipId(rightClip.id);
    setMusicSelected(false);
    showToast('Abschnitt geteilt');
  }, [splitTarget, project, isRecording, clips, edit, showToast]);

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
      stopPlayback();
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
        // Keep the source dry so the noise filter remains fully reversible.
        await recorder.start();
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
    setRecordBusy(true);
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
      setRecordBusy(false);
    }
  }, [isProcessingClip, finalizeRecordingResult, stopPlayback]);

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

  // Quick-Sound-Bar handlers directly on the main screen
  const handleSelectQuickPreset = useCallback(
    (preset: VoicePreset) => {
      if (!project) return;
      const nextSettings = { ...project.audioSettings, voicePreset: preset };
      handleUpdateProject({ audioSettings: nextSettings });
      if (!isPlaying && clips.length > 0) {
        showToast(`Klang: ${VOICE_PRESET_INFO[preset].label}`, 1600);
      }
    },
    [project, handleUpdateProject, isPlaying, clips, savedTotalDuration, showToast],
  );

  const handleToggleQuickAudio = useCallback(
    (key: 'noiseReduction' | 'aiNoiseReduction' | 'normalizeLoudness' | 'trimSilence') => {
      if (!project) return;
      const nextVal = !project.audioSettings[key];
      const nextSettings = { ...project.audioSettings, [key]: nextVal };
      handleUpdateProject({ audioSettings: nextSettings });
      if (!isPlaying) {
        const label =
          key === 'aiNoiseReduction' ? 'KI-Filter' : key === 'noiseReduction'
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
    (
      patch: Partial<
        Pick<AudioEnhancementSettings, 'warmth' | 'clarity' | 'voiceVolume' | 'echo' | 'pitch'>
      >,
    ) => {
      if (!project) return;
      const nextSettings = { ...project.audioSettings, ...patch };
      handleUpdateProject({ audioSettings: nextSettings });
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

    edit({ clips: remaining });
    showToast('Abschnitt gelöscht');
  }, [selectedClip, project, isRecording, clips, replacingClipId, edit, showToast]);

  const handleMoveSelectedClip = useCallback(
    async (direction: -1 | 1) => {
      if (!project || selectedClipIndex < 0 || isRecording) return;
      const targetIdx = selectedClipIndex + direction;
      if (targetIdx < 0 || targetIdx >= clips.length) return;

      playerRef.current?.stop();
      const reordered = [...clips];
      const [moved] = reordered.splice(selectedClipIndex, 1);
      reordered.splice(targetIdx, 0, moved);

      edit({ clips: reordered });
    },
    [project, selectedClipIndex, isRecording, clips, edit],
  );

  const updateSelected = (patch: Partial<AudioClip>) => {
    if (!selectedClip || isRecording) return;
    if ((Object.keys(patch) as (keyof AudioClip)[]).every(key =>
      key === 'effects' ? JSON.stringify(selectedClip.effects) === JSON.stringify(patch.effects)
        : selectedClip[key] === patch[key])) return;
    edit({ clips: clips.map(c => c.id === selectedClip.id ? { ...c, ...patch } : c) });
  };

  const handleDuplicateSelectedClip = useCallback(async () => {
    if (!selectedClip || !project || isRecording || selectedClipIndex < 0) return;
    playerRef.current?.stop();
    triggerHaptic(12);

    const copyClip: AudioClip = {
      ...selectedClip,
      id: createId('clip'),
      createdAt: Date.now(),
      effects: selectedClip.effects ? { ...selectedClip.effects } : undefined,
      gapBefore: undefined,
    };

    const existingBuf = playerRef.current?.getCache().get(selectedClip.id);
    if (existingBuf) {
      playerRef.current?.cacheBuffer(copyClip.id, existingBuf);
    }

    const nextClips = [...clips];
    nextClips.splice(selectedClipIndex + 1, 0, copyClip);

    edit({ clips: nextClips });
    setSelectedClipId(copyClip.id);
    showToast('Abschnitt kopiert');
  }, [selectedClip, selectedClipIndex, project, isRecording, clips, edit, showToast]);

  // Starred Favorite Bookmarks on the Timeline
  const handleToggleBookmarkAtPlayhead = useCallback(() => {
    const data = current.current;
    if (!data || isRecording || data.clips.length === 0) return;
    const total = data.project.totalDuration;
    const pos = Number(Math.max(0, Math.min(total, livePlayheadRef.current)).toFixed(2));
    const existing = data.project.bookmarks ?? [];
    const nearIdx = existing.findIndex((b) => Math.abs(b.time - pos) < 0.75);

    let nextBookmarks: TimelineBookmark[];
    if (nearIdx >= 0) {
      nextBookmarks = existing.filter((_, i) => i !== nearIdx);
      showToast('Favoriten-Stern entfernt', 1400);
    } else {
      const bm: TimelineBookmark = {
        id: createId('bm'),
        time: pos,
        createdAt: Date.now(),
      };
      nextBookmarks = [...existing, bm].sort((a, b) => a.time - b.time);
      triggerHaptic(12);
      showToast(`⭐ Favorit bei ${formatTimeShort(pos)} markiert`, 1600);
    }
    publish(
      {
        ...data,
        project: { ...data.project, bookmarks: nextBookmarks, updatedAt: Date.now() },
      },
      'edit',
    );
  }, [isRecording, publish, showToast]);

  const handleDeleteBookmark = useCallback(
    (bookmarkId: string) => {
      const data = current.current;
      if (!data) return;
      const nextBookmarks = (data.project.bookmarks ?? []).filter((b) => b.id !== bookmarkId);
      publish(
        {
          ...data,
          project: { ...data.project, bookmarks: nextBookmarks, updatedAt: Date.now() },
        },
        'edit',
      );
    },
    [publish],
  );

  // Automatically save ONLY a small selected region [startSec .. endSec] as its own standalone project!
  const handleSaveRegionAsProject = useCallback(
    async (startSec: number, endSec: number) => {
      const data = current.current;
      if (!data || data.clips.length === 0 || endSec <= startSec + 0.1) return;
      const sliced = sliceTimelineWindow(data.clips, startSec, endSec - startSec);
      if (sliced.length === 0) return;

      const label = `${data.project.name} (${formatTimeShort(startSec)}-${formatTimeShort(endSec)})`;
      const newProj = createDefaultProject(label, data.project.folderId ?? null);
      newProj.audioSettings = { ...data.project.audioSettings };
      const partClips: AudioClip[] = sliced.map((c) => ({
        ...c,
        id: createId('clip'),
        projectId: newProj.id,
        createdAt: Date.now(),
        effects: c.effects ? { ...c.effects } : undefined,
      }));
      await saveProjectWithClips(newProj, partClips);
      await refreshProjectList();
      triggerHaptic(14);
      showToast(`Teil gespeichert: ${label}`, 2400);
    },
    [refreshProjectList, showToast],
  );

  // Save ONLY the currently selected clip as its own standalone project in the same folder!
  const handleSaveSelectedClipAsPart = useCallback(async () => {
    if (!selectedClip || !project) return;
    const dur = getClipEffectiveDuration(selectedClip);
    const label = `${project.name} (Teil ${selectedClipIndex + 1} · ${formatTimeShort(dur)})`;
    const newProj = createDefaultProject(label, project.folderId ?? null);
    newProj.audioSettings = { ...project.audioSettings };
    const partClip: AudioClip = {
      ...selectedClip,
      id: createId('clip'),
      projectId: newProj.id,
      gapBefore: undefined,
      createdAt: Date.now(),
      effects: selectedClip.effects ? { ...selectedClip.effects } : undefined,
    };
    await saveProjectWithClips(newProj, [partClip]);
    await refreshProjectList();
    triggerHaptic(14);
    showToast(`Abschnitt als eigene Aufnahme gespeichert!`, 2400);
  }, [selectedClip, selectedClipIndex, project, refreshProjectList, showToast]);

  // Project Management Handlers
  const openProjectById = useCallback(async (projectId: string) => {
    playerRef.current?.stop();
    recorderRef.current?.releaseStream();
    await flush();
    const target = await getProject(projectId);
    if (!target) return;
    const [loadedClips, loadedMusic] = await Promise.all([
      getProjectClips(target),
      getProjectMusic(target.id),
    ]);
    playerRef.current?.clearCache();
    const history = await loadHistory(target.id, loadedClips, loadedMusic);
    publish({ project: target, clips: loadedClips, music: loadedMusic, history }, 'load');
    setSelectedClipId(null);
    setMusicSelected(false);
    setReplacingClipId(null);
    setLastProjectId(target.id);
    const total = loadedClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
    livePlayheadRef.current = total;
    setPlayheadTime(total);
    setView('recorder');
  }, [flush, publish]);

  const handleCreateProject = useCallback(
    async (folderId: string | null = null) => {
      await flush();
      const count = projects.length + 1;
      const fresh = createDefaultProject(`Voiceover ${count}`, folderId);
      await saveProject(fresh);
      await refreshProjectList();
      await openProjectById(fresh.id);
      showToast('Neues Voiceover erstellt');
    },
    [flush, projects.length, refreshProjectList, openProjectById, showToast],
  );

  const handleCreateFolder = useCallback(
    async (name: string) => {
      await createFolder(name);
      await refreshProjectList();
      showToast(`Ordner „${name}“ angelegt`);
    },
    [refreshProjectList, showToast],
  );

  const handleRenameFolder = useCallback(
    async (folderId: string, name: string) => {
      await renameFolder(folderId, name);
      await refreshProjectList();
      showToast('Ordner umbenannt');
    },
    [refreshProjectList, showToast],
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      await deleteFolder(folderId);
      await refreshProjectList();
      showToast('Ordner entfernt (Aufnahmen behalten)');
    },
    [refreshProjectList, showToast],
  );

  const handleMoveProjectsToFolder = useCallback(
    async (projectIds: string[], folderId: string | null) => {
      await moveProjectsToFolder(projectIds, folderId);
      if (current.current && projectIds.includes(current.current.project.id)) {
        publish(
          {
            ...current.current,
            project: { ...current.current.project, folderId },
          },
          'load',
        );
      }
      await refreshProjectList();
      showToast(
        projectIds.length === 1
          ? 'In Ordner verschoben'
          : `${projectIds.length} Aufnahmen verschoben`,
      );
    },
    [publish, refreshProjectList, showToast],
  );

  const handleDeleteMultipleProjects = useCallback(
    async (projectIds: string[]) => {
      if (projectIds.length === 0) return;
      await deleteMultipleProjects(projectIds);
      const remaining = await listProjects();
      setProjects(remaining);
      if (project && projectIds.includes(project.id)) {
        playerRef.current?.stop();
        playerRef.current?.clearCache();
        const next = remaining[0] ?? (await saveProject(createDefaultProject('Neues Voiceover')));
        const [nextClips, nextMusic] = await Promise.all([
          getProjectClips(next),
          getProjectMusic(next.id),
        ]);
        const history = await loadHistory(next.id, nextClips, nextMusic);
        publish({ project: next, clips: nextClips, music: nextMusic, history }, 'load');
        if (!remaining.length) setProjects([next]);
        seek(next.totalDuration);
      }
      showToast(`${projectIds.length} Aufnahmen gelöscht`);
    },
    [project, publish, seek, showToast],
  );

  // Batch-import multiple audio/video files at once -> each file becomes its own SEPARATE project!
  const handleBatchImportFiles = useCallback(
    async (files: File[], folderId: string | null) => {
      if (files.length === 0) return;
      setMenuBusyMessage(`Importiere 1/${files.length} …`);
      let importedCount = 0;
      try {
        const ctx = await playerRef.current?.ensureContext();
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 42) || `Import ${i + 1}`;
          setMenuBusyMessage(`Importiere ${i + 1}/${files.length}: ${cleanName} …`);
          try {
            const safeBlob = file.slice(0, file.size, file.type || 'audio/mp4');
            const decoded = await decodeBlobToAudioBuffer(safeBlob, ctx);
            if (!Number.isFinite(decoded.duration) || decoded.duration <= 0.05) continue;
            const peaks = extractWaveformPeaks(decoded);

            const isVideoFile =
              file.type.startsWith('video/') || /\.(mp4|mov|m4v|3gp|webm)$/i.test(file.name);
            let storedBlob: Blob = safeBlob;
            let storedMime = file.type || 'audio/mp4';
            if (isVideoFile && file.size > 25 * 1024 * 1024) {
              try {
                const compactMp3 = await encodeMp3Blob(
                  {
                    sampleRate: decoded.sampleRate,
                    channels: [decoded.getChannelData(0)],
                    length: decoded.length,
                    duration: decoded.duration,
                  },
                  128,
                );
                if (compactMp3.size > 0 && compactMp3.size < safeBlob.size) {
                  storedBlob = compactMp3;
                  storedMime = 'audio/mpeg';
                }
              } catch {
                // Keep original blob
              }
            }

            const newProj = createDefaultProject(cleanName, folderId);
            const clip: AudioClip = {
              id: createId('clip'),
              projectId: newProj.id,
              blob: storedBlob,
              mimeType: storedMime,
              duration: decoded.duration,
              trimStart: 0,
              trimEnd: decoded.duration,
              peaks,
              createdAt: Date.now() + i,
              label: cleanName,
            };
            await saveProjectWithClips(newProj, [clip]);
            importedCount++;
          } catch {
            // Skip unreadable file and continue importing the rest
          }
        }
        await refreshProjectList();
        showToast(
          importedCount === 1
            ? '1 Aufnahme separat importiert'
            : `${importedCount} Aufnahmen separat importiert`,
        );
      } finally {
        setMenuBusyMessage(null);
      }
    },
    [refreshProjectList, showToast],
  );

  // Batch-export & simultaneously share/download multiple selected projects!
  const handleBatchExportProjects = useCallback(
    async (projectIds: string[], format: ExportFormat) => {
      if (projectIds.length === 0) return;
      const results: ExportResult[] = [];
      try {
        for (let i = 0; i < projectIds.length; i++) {
          const p = await getProject(projectIds[i]);
          if (!p) continue;
          const [pClips, pMusic] = await Promise.all([getProjectClips(p), getProjectMusic(p.id)]);
          if (pClips.length === 0) continue;

          setMenuBusyMessage(`Exportiere ${i + 1}/${projectIds.length}: ${p.name} …`);
          const totalDur = pClips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0);
          const tempCache = new Map<string, AudioBuffer>();
          let res: ExportResult;
          if (totalDur > 180) {
            res = await exportLongTimelineStreaming(
              pClips,
              tempCache,
              p.audioSettings,
              pMusic,
              p.name,
              format,
              (pct) =>
                setMenuBusyMessage(
                  `Exportiere ${i + 1}/${projectIds.length}: ${p.name} (${pct} %)`,
                ),
            );
          } else {
            const pcm = await mergeClipsToPCM(pClips, tempCache, p.audioSettings, 44100, pMusic);
            res = await exportPCMToFormat(pcm, p.name, format);
          }
          results.push(res);
        }

        if (results.length === 0) {
          showToast('Keine Audiodaten in den ausgewählten Projekten.');
          return;
        }

        const outcome = await shareMultipleAudioFiles(results).catch(() => 'unsupported' as const);
        if (outcome === 'shared') {
          showToast(`${results.length} Dateien geteilt!`);
        } else if (outcome === 'unsupported') {
          for (const r of results) {
            downloadAudioFile(r);
          }
          showToast(`${results.length} Dateien heruntergeladen!`);
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? `Export fehlgeschlagen: ${err.message}` : 'Export fehlgeschlagen.',
        );
      } finally {
        setMenuBusyMessage(null);
      }
    },
    [showToast],
  );

  const handleRenameProject = useCallback(
    async (projectId: string, newName: string) => {
      if (current.current?.project.id === projectId && view === 'recorder') {
        handleUpdateProject({ name: newName });
        return;
      }
      const updated = await renameProject(projectId, newName);
      if (updated && current.current?.project.id === projectId) publish({ ...current.current, project: updated }, 'load');
      await refreshProjectList();
    },
    [view, handleUpdateProject, publish, refreshProjectList],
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
        const next = remaining[0] ?? await saveProject(createDefaultProject('Neues Voiceover'));
        const [nextClips, nextMusic] = await Promise.all([
          getProjectClips(next), getProjectMusic(next.id),
        ]);
        const history = await loadHistory(next.id, nextClips, nextMusic);
        publish({ project: next, clips: nextClips, music: nextMusic, history }, 'load');
        if (!remaining.length) setProjects([next]);
        setLastProjectId(next.id);
        seek(next.totalDuration);
      }
      showToast('Projekt gelöscht');
    },
    [project?.id, showToast, publish, seek],
  );

  const selectClip = useCallback((id: string | null) => {
    setSelectedClipId(id);
    if (id) setMusicSelected(false);
    if (id !== replacingClipIdRef.current) setReplacingClipId(null);
  }, []);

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
      <>
        <ProjectsView
          projects={projects}
          folders={folders}
          activeProjectId={project.id}
          busyMessage={menuBusyMessage}
          onCreateProject={(folderId) => void handleCreateProject(folderId)}
          onOpenProject={(id) => void openProjectById(id)}
          onRenameProject={(id, name) => void handleRenameProject(id, name)}
          onDuplicateProject={(id) => void handleDuplicateProject(id)}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          onDeleteMultipleProjects={(ids) => void handleDeleteMultipleProjects(ids)}
          onCreateFolder={(name) => void handleCreateFolder(name)}
          onRenameFolder={(id, name) => void handleRenameFolder(id, name)}
          onDeleteFolder={(id) => void handleDeleteFolder(id)}
          onMoveProjectsToFolder={(ids, folderId) => void handleMoveProjectsToFolder(ids, folderId)}
          onBatchImportFiles={(files, folderId) => void handleBatchImportFiles(files, folderId)}
          onBatchExportProjects={(ids, fmt) => void handleBatchExportProjects(ids, fmt)}
        />
        {toast && (
          <div
            role="status"
            className="pointer-events-none fixed top-14 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-full px-4 py-1.5 text-xs font-medium shadow-lg"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <span>{toast}</span>
          </div>
        )}
      </>
    );
  }

  const targetDiff =
    project.targetDuration !== null ? savedTotalDuration - project.targetDuration : null;
  const isOverTarget = targetDiff !== null && targetDiff > 0.5;
  const isNearTarget =
    targetDiff !== null && targetDiff >= -2 && targetDiff <= 0.5 && savedTotalDuration > 0;

  return (
    <div className="safe-top safe-bottom mx-auto flex h-full w-full max-w-lg flex-col justify-between px-4">
      {/* Hidden native file inputs for iPhone Audio/Video/Voice-Memo Import & Music Import */}
      <input
        ref={importVoiceInputRef}
        type="file"
        multiple
        accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac,.ogg,.opus,.webm,.caf,.aiff,.aif,.flac,.mp4,.mov,.3gp"
        data-testid="import-voice-input"
        className="hidden"
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          if (list.length > 0) void handleImportVoiceFiles(list);
        }}
      />
      <input
        ref={importMusicInputRef}
        type="file"
        accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac,.ogg,.opus,.webm,.caf,.aiff,.aif,.flac,.mp4,.mov"
        data-testid="import-music-input"
        className="hidden"
        onChange={(e) => void handleImportMusicFile(e.target.files?.[0])}
      />

      {/* Top Bar */}
      <header inert={recordBusy || isProcessingClip} className="flex items-center justify-between py-1.5">
        <button
          type="button"
          data-testid="open-projects-btn"
          onClick={async () => {
            if (isRecording || recordMutexRef.current) return;
            stopPlayback();
            recorderRef.current?.releaseStream();
            setIsProcessingClip(true);
            try {
              await flush();
              await refreshProjectList();
              setView('projects');
            } catch {
              setErrorBanner('Projekt konnte nicht gespeichert oder geöffnet werden.');
            } finally {
              setIsProcessingClip(false);
            }
          }}
          disabled={isRecording || isProcessingClip || isStartingRecord}
          className="flex min-w-0 items-center gap-1 rounded-xl py-1 pr-2 text-left transition-opacity disabled:opacity-40"
        >
          <ChevronLeft size={22} style={{ color: 'var(--text-secondary)' }} />
          <div className="min-w-0">
            <div className="truncate text-lg font-bold tracking-tight">VoiceCut</div>
            {project.name !== 'Mein erstes Voiceover' && (
              <div
                dir="auto"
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
      <main inert={recordBusy || isProcessingClip} className="flex flex-1 flex-col justify-between gap-2 overflow-y-auto py-0.5">
        {/* Optional Teleprompter */}
        <TeleprompterCard
          project={project}
          isRecording={isRecording}
          onUpdateProject={handleUpdateProject}
        />

        {/* Live Large-File Import Progress Banner */}
        {importStatus && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium"
            style={{
              backgroundColor: 'rgba(44, 156, 144, 0.14)',
              borderColor: 'rgba(44, 156, 144, 0.35)',
              color: 'var(--clip-teal-border)',
            }}
          >
            <Loader2 size={15} className="shrink-0 animate-spin" />
            <span>{importStatus}</span>
          </div>
        )}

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
            bookmarks={project.bookmarks ?? []}
            onToggleBookmarkAtPlayhead={handleToggleBookmarkAtPlayhead}
            onDeleteBookmark={handleDeleteBookmark}
            onSaveRegionAsProject={(s, e) => void handleSaveRegionAsProject(s, e)}
            onSelectClip={selectClip}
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
            projectPreset={project.audioSettings.voicePreset}
            onPlaySolo={() => void handlePlaySelectedClip()}
            onStopPlay={() => playerRef.current?.stop()}
            onToggleReplace={() =>
              setReplacingClipId((prev) => (prev === selectedClip.id ? null : selectedClip.id))
            }
            onDuplicate={() => void handleDuplicateSelectedClip()}
            onSaveClipAsPart={() => void handleSaveSelectedClipAsPart()}
            onMoveLeft={() => void handleMoveSelectedClip(-1)}
            onMoveRight={() => void handleMoveSelectedClip(1)}
            onUpdateTrim={(trimStart, trimEnd) => updateSelected({ trimStart, trimEnd })}
            onUpdateGapBefore={gap => updateSelected({ gapBefore: gap > 0.05 ? gap : undefined })}
            onResetTrim={() => updateSelected({ trimStart: 0, trimEnd: selectedClip.duration, gapBefore: undefined })}
            onUpdateEffects={effects => updateSelected({ effects })}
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

      {/* Status feedback */}
      {toast && (
        <div
          role="status"
          className="pointer-events-none fixed top-14 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-full px-4 py-1.5 text-xs font-medium shadow-lg"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <span>{toast}</span>
        </div>
      )}

      {/* Bottom One-Handed Controls */}
      <footer className="mt-1.5 space-y-3 pt-1">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center">
          <div className="flex justify-center gap-1">
            {([false, true] as const).map(redo => {
              const label = redo ? 'Wiederholen' : 'Rückgängig';
              const shortcut = redo ? 'Strg+Y' : 'Strg+Z';
              const stack = redo ? editor?.history.future : editor?.history.past;
              const Icon = redo ? Redo2 : Undo2;
              return (
                <button key={label} type="button" data-testid={redo ? 'redo-btn' : 'undo-btn'}
                  onClick={() => handleHistory(redo)} disabled={historyBlocked || !stack?.length}
                  title={label + ' (' + shortcut + ')'} aria-label={label}
                  aria-keyshortcuts={redo ? 'Control+y Meta+Shift+z Control+Shift+z' : 'Control+z Meta+z'}
                  className="flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl py-1.5 active:scale-95 disabled:opacity-30">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--bg-card)]">
                    <Icon size={20} />
                  </span>
                  <span className="text-[10px] font-medium text-[var(--text-secondary)] min-[405px]:text-[11px]">
                    {label}
                  </span>
                </button>
              );
            })}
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
              disabled={recordBusy || isRecording || isProcessingClip || isPreparingPlay || clips.length === 0}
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
            stopPlayback();
            recorderRef.current?.releaseStream(true);
            setShowExport(true);
          }}
          disabled={recordBusy || isRecording || isProcessingClip || clips.length === 0}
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
          startFreshOnLaunch={startFreshOnLaunch}
          onChangeDefaultExportFormat={(fmt) => {
            setDefaultExportFormat(fmt);
            try {
              localStorage.setItem(DEFAULT_EXPORT_FORMAT_KEY, fmt);
            } catch {
              // ignore
            }
          }}
          onChangeStartFreshOnLaunch={(enabled) => {
            setStartFreshOnLaunch(enabled);
            try {
              localStorage.setItem(START_FRESH_ON_LAUNCH_KEY, String(enabled));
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
              {music ? ' und die Musik-Spur' : ''} werden entfernt. Du kannst das rückgängig machen. Dein Sprechertext bleibt erhalten.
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
