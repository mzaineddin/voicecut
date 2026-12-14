import type { AudioClip, AudioEnhancementSettings, BackgroundMusic } from './types';
import { getClipTimelineSpan } from './types';
import type { EditorData } from './storage/db';

export interface Snapshot {
  clips: AudioClip[];
  music: BackgroundMusic | null;
  audioSettings: AudioEnhancementSettings;
  selectedClipId: string | null;
  musicSelected: boolean;
  position: number;
}

export interface AudioHistory {
  past: Snapshot[];
  future: Snapshot[];
}

// Snapshots share immutable clips, waveform arrays and audio Blobs. A drag adds
// just one snapshot, independent of how many input events the browser emits.
export function recordEdit(history: AudioHistory, before: Snapshot): AudioHistory {
  return { past: [...history.past.slice(-49), before], future: [] };
}

export function travel(history: AudioHistory, current: Snapshot, redo: boolean) {
  const { past, future } = history;
  const target = (redo ? future : past).at(-1);
  if (!target) return;
  return {
    target,
    history: redo
      ? { past: [...past, current], future: future.slice(0, -1) }
      : { past: past.slice(0, -1), future: [...future, current] },
  };
}

export function withAudio(data: EditorData, audio: Pick<Snapshot, 'clips' | 'music' | 'audioSettings'>,
  history: AudioHistory): EditorData {
  const { clips, music, audioSettings } = audio;
  const project = {
    ...data.project,
    audioSettings,
    updatedAt: Date.now(),
    clipIds: clips.map(c => c.id),
    totalDuration: clips.reduce((sum, c) => sum + getClipTimelineSpan(c), 0),
  };
  return { project, clips, music, history };
}

// A background decode is a correction to the source, not a user edit. Apply
// it even to a take that has already been undone, split or duplicated.
export function refineSource(data: EditorData, blob: Blob, duration: number, peaks: number[]) {
  const corrected = new Map<AudioClip, AudioClip>();
  const refine = (clips: AudioClip[]) => {
    if (!clips.some(c => c.blob === blob)) return clips;
    return clips.map(c => {
      if (c.blob !== blob) return c;
      if (!corrected.has(c)) {
        const trimEnd = c.trimEnd === c.duration ? duration : Math.min(c.trimEnd, duration);
        corrected.set(c, {
          ...c, duration, peaks, trimEnd,
          trimStart: Math.min(c.trimStart, Math.max(0, trimEnd - 0.01)),
        });
      }
      return corrected.get(c)!;
    });
  };
  const update = (s: Snapshot) => ({ ...s, clips: refine(s.clips) });
  const clips = refine(data.clips);
  const past = data.history.past.map(update);
  const future = data.history.future.map(update);
  if (!corrected.size) return data;
  return withAudio(data, { clips, music: data.music, audioSettings: data.project.audioSettings },
    { past, future });
}
