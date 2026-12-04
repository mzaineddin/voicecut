import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getClipEffectiveDuration, type AudioClip } from '../types';

interface AudioTimelineProps {
  clips: AudioClip[];
  selectedClipId: string | null;
  replacingClipId: string | null;
  isRecording: boolean;
  liveRecordingElapsed: number;
  liveRecordingPeaks: number[];
  playheadTime: number;
  isPlaying: boolean;
  targetDuration: number | null;
  onSelectClip: (clipId: string | null) => void;
  onSeek: (timeSeconds: number) => void;
}

const PIXELS_PER_SECOND = 44;
const MIN_CLIP_WIDTH_PX = 20;

/**
 * Slices a clip's stored peaks proportionally to its [trimStart, trimEnd] bounds.
 */
function getTrimmedPeaks(clip: AudioClip): number[] {
  if (!clip.peaks || clip.peaks.length === 0) {
    return [0.2, 0.45, 0.7, 0.5, 0.3];
  }
  if (clip.duration <= 0) return clip.peaks;
  const startFrac = Math.max(0, Math.min(1, clip.trimStart / clip.duration));
  const endFrac = Math.max(startFrac, Math.min(1, clip.trimEnd / clip.duration));
  const startIdx = Math.floor(startFrac * clip.peaks.length);
  const endIdx = Math.max(startIdx + 1, Math.ceil(endFrac * clip.peaks.length));
  return clip.peaks.slice(startIdx, endIdx);
}

/**
 * Resamples peaks array to a desired bar count so waveform bars fill the clip evenly.
 */
function resamplePeaks(peaks: number[], targetBars: number): number[] {
  const count = Math.max(4, targetBars);
  if (peaks.length === 0) return Array(count).fill(0.15);
  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    const pos = (i / count) * peaks.length;
    const idx = Math.min(peaks.length - 1, Math.floor(pos));
    result.push(peaks[idx]);
  }
  return result;
}

export const AudioTimeline: React.FC<AudioTimelineProps> = ({
  clips,
  selectedClipId,
  replacingClipId,
  isRecording,
  liveRecordingElapsed,
  liveRecordingPeaks,
  playheadTime,
  isPlaying,
  targetDuration,
  onSelectClip,
  onSeek,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const clipLayouts = useMemo(() => {
    let cursorSec = 0;
    let cursorPx = 0;
    return clips.map((clip, index) => {
      const duration = getClipEffectiveDuration(clip);
      const widthPx = Math.max(MIN_CLIP_WIDTH_PX, duration * PIXELS_PER_SECOND);
      const item = {
        clip,
        index,
        startSec: cursorSec,
        endSec: cursorSec + duration,
        duration,
        leftPx: cursorPx,
        widthPx,
      };
      cursorSec += duration;
      cursorPx += widthPx;
      return item;
    });
  }, [clips]);

  const savedDuration = clipLayouts.length > 0 ? clipLayouts[clipLayouts.length - 1].endSec : 0;
  const savedWidthPx =
    clipLayouts.length > 0
      ? clipLayouts[clipLayouts.length - 1].leftPx + clipLayouts[clipLayouts.length - 1].widthPx
      : 0;

  const isAppendingRecording = isRecording && !replacingClipId;
  const liveWidthPx = isAppendingRecording
    ? Math.max(20, liveRecordingElapsed * PIXELS_PER_SECOND)
    : 0;

  const displayedTotalDuration = isAppendingRecording
    ? savedDuration + liveRecordingElapsed
    : savedDuration;

  const rulerMaxSeconds = Math.max(
    15,
    targetDuration ? Math.ceil(targetDuration / 5) * 5 + 5 : 20,
    Math.ceil((displayedTotalDuration + 8) / 5) * 5,
  );

  const trackWidthPx = Math.max(
    rulerMaxSeconds * PIXELS_PER_SECOND,
    savedWidthPx + liveWidthPx + 140,
  );

  // Convert playheadTime (seconds) -> exact pixel X coordinate across clips
  const playheadX = useMemo(() => {
    if (isAppendingRecording) {
      return savedWidthPx + liveWidthPx;
    }
    if (clipLayouts.length === 0) return 0;
    if (playheadTime <= 0) return 0;
    for (const item of clipLayouts) {
      if (playheadTime <= item.endSec) {
        const frac = item.duration > 0 ? (playheadTime - item.startSec) / item.duration : 0;
        return item.leftPx + frac * item.widthPx;
      }
    }
    return savedWidthPx;
  }, [clipLayouts, playheadTime, isAppendingRecording, savedWidthPx, liveWidthPx]);

  // Auto-scroll smoothly while recording or playing
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || isScrubbing) return;
    if (isRecording || isPlaying) {
      const visibleWidth = el.clientWidth;
      const targetScroll = playheadX - visibleWidth * 0.72;
      if (targetScroll > el.scrollLeft || playheadX < el.scrollLeft + 24) {
        el.scrollLeft = Math.max(0, targetScroll);
      }
    }
  }, [playheadX, isRecording, isPlaying, isScrubbing]);

  const seekAtClientX = (clientX: number) => {
    if (isRecording || clipLayouts.length === 0 || !rulerRef.current) return;
    const rect = rulerRef.current.getBoundingClientRect();
    const clickX = Math.max(0, clientX - rect.left);

    for (const item of clipLayouts) {
      if (clickX <= item.leftPx + item.widthPx) {
        const frac = Math.max(0, Math.min(1, (clickX - item.leftPx) / item.widthPx));
        onSeek(item.startSec + frac * item.duration);
        return;
      }
    }
    onSeek(savedDuration);
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isRecording || clipLayouts.length === 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    seekAtClientX(e.clientX);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    seekAtClientX(e.clientX);
  };

  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    setIsScrubbing(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const ticks: number[] = [];
  for (let s = 0; s <= rulerMaxSeconds; s += 5) {
    ticks.push(s);
  }

  return (
    <div className="w-full select-none">
      <div
        ref={scrollRef}
        className="timeline-scroll relative w-full overflow-x-auto pb-2 pt-1"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div
          className="relative px-3"
          style={{ width: `${trackWidthPx + 24}px`, minWidth: '100%' }}
        >
          {/* Time Ruler (supports tap & smooth finger-drag scrubbing) */}
          <div
            ref={rulerRef}
            onPointerDown={handleRulerPointerDown}
            onPointerMove={handleRulerPointerMove}
            onPointerUp={handleRulerPointerUp}
            onPointerCancel={handleRulerPointerUp}
            className="relative mb-2 h-8 cursor-pointer touch-none"
            role="slider"
            aria-label="Zeitachse"
            aria-valuemin={0}
            aria-valuemax={Math.round(savedDuration * 10) / 10}
            aria-valuenow={Math.round(playheadTime * 10) / 10}
            tabIndex={0}
          >
            {ticks.map((sec) => {
              const x = sec * PIXELS_PER_SECOND;
              const isTargetMark = targetDuration !== null && sec === targetDuration;
              return (
                <div
                  key={sec}
                  className="absolute top-0 flex flex-col items-start"
                  style={{ left: `${x}px` }}
                >
                  <span
                    className="text-[11px] font-medium tabular-nums"
                    style={{
                      color: isTargetMark ? 'var(--accent-red)' : 'var(--text-muted)',
                    }}
                  >
                    {sec}s
                  </span>
                  <div
                    className="mt-1 h-2.5 w-[1.5px] rounded-full"
                    style={{
                      backgroundColor: isTargetMark
                        ? 'var(--accent-red)'
                        : 'var(--border-strong)',
                    }}
                  />
                </div>
              );
            })}

            {/* Subtle 1-second intermediate ticks */}
            {Array.from({ length: rulerMaxSeconds }, (_, s) => s)
              .filter((s) => s % 5 !== 0)
              .map((sec) => (
                <div
                  key={`sub-${sec}`}
                  className="absolute bottom-0.5 h-1 w-[1px] opacity-35"
                  style={{
                    left: `${sec * PIXELS_PER_SECOND}px`,
                    backgroundColor: 'var(--border-strong)',
                  }}
                />
              ))}
          </div>

          {/* Clips Track */}
          <div
            className="relative flex h-[96px] items-center"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                onSelectClip(null);
              }
            }}
          >
            {/* Subtle target duration vertical guide */}
            {targetDuration !== null && targetDuration > 0 && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed opacity-45"
                style={{
                  left: `${targetDuration * PIXELS_PER_SECOND}px`,
                  borderColor: 'var(--accent-red)',
                }}
              />
            )}

            {/* Empty state hint */}
            {clips.length === 0 && !isRecording && (
              <div
                className="flex h-[88px] w-full max-w-[340px] items-center justify-center rounded-2xl border border-dashed px-4 text-center text-xs"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-muted)',
                  backgroundColor: 'var(--bg-card)',
                }}
              >
                Tippe unten auf <strong className="mx-1 text-[var(--text-primary)]">Aufnehmen</strong>, um deinen ersten Satz einzusprechen.
              </div>
            )}

            {/* Saved Audio Clips (arranged seamlessly back-to-back, zero audio gaps) */}
            {clipLayouts.map(({ clip, index, widthPx, duration }) => {
              const isSelected = clip.id === selectedClipId;
              const isBeingReplaced = clip.id === replacingClipId;
              const isReplacingLive = isBeingReplaced && isRecording;

              const barCount = Math.max(5, Math.floor((widthPx - 12) / 5));
              const rawPeaks = isReplacingLive ? liveRecordingPeaks : getTrimmedPeaks(clip);
              const bars = resamplePeaks(rawPeaks, barCount);

              const isCrimson = isSelected || isBeingReplaced;

              return (
                <button
                  key={clip.id}
                  type="button"
                  data-testid={`timeline-clip-${index}`}
                  onClick={() => {
                    if (!isRecording) {
                      onSelectClip(isSelected ? null : clip.id);
                    }
                  }}
                  aria-label={`Audioabschnitt ${index + 1}, ${duration.toFixed(1)} Sekunden`}
                  aria-pressed={isSelected}
                  className="group relative mr-[2px] flex h-[88px] shrink-0 items-center justify-center overflow-hidden rounded-[14px] border-2 px-1.5 transition-all"
                  style={{
                    width: `${Math.max(MIN_CLIP_WIDTH_PX, widthPx - 2)}px`,
                    backgroundColor: isCrimson ? 'var(--clip-red)' : 'var(--clip-teal)',
                    borderColor: isSelected
                      ? '#ffffff'
                      : isCrimson
                        ? 'var(--clip-red-border)'
                        : 'var(--clip-teal-border)',
                    boxShadow: isSelected ? '0 0 0 2px rgba(240, 50, 75, 0.35)' : 'none',
                  }}
                >
                  {/* Clip index pill */}
                  <span className="pointer-events-none absolute top-1 left-1.5 rounded bg-black/30 px-1 py-0.2 text-[10px] font-semibold text-white/90 tabular-nums">
                    {index + 1}
                  </span>

                  {/* Clip duration badge on wider clips */}
                  {widthPx >= 64 && (
                    <span className="pointer-events-none absolute right-1.5 bottom-1 rounded bg-black/25 px-1 text-[9px] font-medium text-white/85 tabular-nums">
                      {duration.toFixed(1).replace('.', ',')}s
                    </span>
                  )}

                  {/* Waveform bars */}
                  <div className="flex h-full w-full items-center justify-center gap-[2.5px]">
                    {bars.map((peak, bIdx) => (
                      <span
                        key={bIdx}
                        className="w-[2.5px] rounded-full bg-white/90"
                        style={{
                          height: `${Math.max(12, Math.round(peak * 66))}%`,
                        }}
                      />
                    ))}
                  </div>
                </button>
              );
            })}

            {/* Live Recording Clip (red, growing in real-time with live waveform) */}
            {isAppendingRecording && (
              <div
                data-testid="live-recording-clip"
                className="relative flex h-[88px] shrink-0 items-center justify-center overflow-hidden rounded-[14px] border-2 px-1.5"
                style={{
                  width: `${liveWidthPx}px`,
                  backgroundColor: 'var(--clip-red)',
                  borderColor: 'var(--clip-red-border)',
                }}
              >
                <span className="pointer-events-none absolute top-1 left-1.5 flex items-center gap-1 rounded bg-black/35 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                  REC
                </span>
                <div className="flex h-full w-full items-center justify-end gap-[2.5px] overflow-hidden">
                  {resamplePeaks(
                    liveRecordingPeaks.length > 0 ? liveRecordingPeaks : [0.2, 0.3],
                    Math.max(4, Math.floor((liveWidthPx - 12) / 5)),
                  ).map((peak, idx) => (
                    <span
                      key={idx}
                      className="w-[2.5px] shrink-0 rounded-full bg-white/95"
                      style={{
                        height: `${Math.max(12, Math.round(peak * 68))}%`,
                      }}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Vertical Playhead Line */}
            {(clips.length > 0 || isRecording) && (
              <div
                className="pointer-events-none absolute -top-2 -bottom-2 z-10 w-[3px] rounded-full shadow-sm"
                style={{
                  left: `${playheadX}px`,
                  backgroundColor: 'var(--playhead)',
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
