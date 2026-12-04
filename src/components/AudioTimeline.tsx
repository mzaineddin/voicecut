import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  onUserScrubStart?: () => void;
}

const PIXELS_PER_SECOND = 48;
const MIN_CLIP_WIDTH_PX = 20;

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
  onUserScrubStart,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(360);

  // Prevents programmatic scrollLeft updates from triggering delayed iOS Safari scroll feedback loops
  const ignoreScrollUntilRef = useRef(0);
  const lastProgrammaticTargetRef = useRef<number | null>(null);
  const userTouchingRef = useRef(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const halfWidth = Math.floor(containerWidth / 2);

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

  const contentWidthPx = Math.max(
    rulerMaxSeconds * PIXELS_PER_SECOND,
    savedWidthPx + liveWidthPx + 40,
  );

  // Convert timeline seconds -> X pixel offset (which equals scrollLeft to place it under the fixed center playhead!)
  const timeToX = useCallback(
    (timeSec: number): number => {
      if (isAppendingRecording) {
        return savedWidthPx + liveWidthPx;
      }
      if (clipLayouts.length === 0 || timeSec <= 0) return 0;
      for (const item of clipLayouts) {
        if (timeSec <= item.endSec) {
          const frac = item.duration > 0 ? (timeSec - item.startSec) / item.duration : 0;
          return item.leftPx + frac * item.widthPx;
        }
      }
      return savedWidthPx;
    },
    [clipLayouts, isAppendingRecording, savedWidthPx, liveWidthPx],
  );

  // Convert scrollLeft pixel offset -> exact timeline seconds under the center playhead
  const xToTime = useCallback(
    (xPx: number): number => {
      if (clipLayouts.length === 0 || xPx <= 0) return 0;
      if (xPx >= savedWidthPx) return savedDuration;
      for (const item of clipLayouts) {
        if (xPx <= item.leftPx + item.widthPx) {
          const frac = Math.max(0, Math.min(1, (xPx - item.leftPx) / item.widthPx));
          return item.startSec + frac * item.duration;
        }
      }
      return savedDuration;
    },
    [clipLayouts, savedWidthPx, savedDuration],
  );

  const playheadX = timeToX(playheadTime);

  // Keep scrollLeft synced with playheadX during playback, recording, or programmatic seeks
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (userTouchingRef.current && !isPlaying && !isRecording) return;

    const targetScroll = Math.max(0, Math.round(playheadX));
    if (Math.abs(el.scrollLeft - targetScroll) <= 1) return;

    ignoreScrollUntilRef.current = performance.now() + 180;
    lastProgrammaticTargetRef.current = targetScroll;
    el.scrollLeft = targetScroll;
  }, [playheadX, isPlaying, isRecording, halfWidth]);

  // Live CapCut-style scrubbing: swiping timeline moves clips under the fixed white center playhead
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (isRecording || isPlaying) return;
    if (
      !userTouchingRef.current &&
      performance.now() < ignoreScrollUntilRef.current &&
      lastProgrammaticTargetRef.current !== null &&
      Math.abs(el.scrollLeft - lastProgrammaticTargetRef.current) <= 3
    ) {
      return;
    }
    if (clipLayouts.length === 0) return;
    const clampedX = Math.max(0, Math.min(savedWidthPx, el.scrollLeft));
    const nextSec = xToTime(clampedX);
    onSeek(nextSec);
  };

  const handleRulerTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isRecording || clipLayouts.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = Math.max(0, e.clientX - rect.left);
    const nextSec = xToTime(clickX);
    onSeek(nextSec);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ left: Math.min(savedWidthPx, clickX), behavior: 'smooth' });
    }
  };

  const ticks: number[] = [];
  for (let s = 0; s <= rulerMaxSeconds; s += 5) {
    ticks.push(s);
  }

  return (
    <div ref={containerRef} className="w-full select-none">
      {/* Timeline Viewport with Fixed Center Playhead (stops cleanly right below clips!) */}
      <div className="relative w-full">
        {/* FIXED CENTER WHITE PLAYHEAD LINE (CapCut / TikTok style!) */}
        {(clips.length > 0 || isRecording) && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-4 bottom-2 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center"
          >
            <span
              className="h-2.5 w-2.5 rounded-full shadow-md"
              style={{ backgroundColor: 'var(--playhead)' }}
            />
            <span
              className="-mt-0.5 w-[3px] flex-1 rounded-full shadow-md"
              style={{ backgroundColor: 'var(--playhead)' }}
            />
          </div>
        )}

        {/* Horizontally Scrollable Track (clips glide underneath the fixed white playhead) */}
        <div
          ref={scrollRef}
        data-testid="timeline-scroll-container"
        onScroll={handleScroll}
        onPointerDown={() => {
          userTouchingRef.current = true;
          if (isPlaying) {
            onUserScrubStart?.();
          }
        }}
        onPointerUp={() => {
          userTouchingRef.current = false;
        }}
        onPointerCancel={() => {
          userTouchingRef.current = false;
        }}
        onTouchStart={() => {
          userTouchingRef.current = true;
          if (isPlaying) {
            onUserScrubStart?.();
          }
        }}
        onTouchEnd={() => {
          userTouchingRef.current = false;
        }}
        className="timeline-scroll relative w-full overflow-x-auto pb-2 pt-1"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div
          className="relative flex"
          style={{ width: `${halfWidth + contentWidthPx + halfWidth}px` }}
        >
          {/* Left Spacer = 50% viewport so 0s aligns with center playhead */}
          <div style={{ width: `${halfWidth}px` }} className="shrink-0" />

          {/* Main Content Track starting at x = 0 */}
          <div className="relative shrink-0" style={{ width: `${contentWidthPx}px` }}>
            {/* Time Ruler */}
            <div
              onClick={handleRulerTap}
              className="relative mb-2 h-7 cursor-pointer"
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
                      className="mt-0.5 h-2.5 w-[1.5px] rounded-full"
                      style={{
                        backgroundColor: isTargetMark
                          ? 'var(--accent-red)'
                          : 'var(--border-strong)',
                      }}
                    />
                  </div>
                );
              })}

              {/* Subtle 1-second ticks */}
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
              className="relative flex h-[92px] items-center"
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  onSelectClip(null);
                }
              }}
            >
              {/* Target duration vertical guide */}
              {targetDuration !== null && targetDuration > 0 && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed opacity-45"
                  style={{
                    left: `${targetDuration * PIXELS_PER_SECOND}px`,
                    borderColor: 'var(--accent-red)',
                  }}
                />
              )}

              {/* Empty state hint centered nicely */}
              {clips.length === 0 && !isRecording && (
                <div
                  className="flex h-[84px] w-[280px] -translate-x-1/2 items-center justify-center rounded-2xl border border-dashed px-4 text-center text-xs"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-muted)',
                    backgroundColor: 'var(--bg-card)',
                  }}
                >
                  <p className="m-0 leading-relaxed">
                    Tippe unten auf{' '}
                    <strong className="font-semibold text-[var(--text-primary)]">Aufnehmen</strong>,
                    um deinen ersten Satz einzusprechen.
                  </p>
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
                    className="group relative mr-[2px] flex h-[84px] shrink-0 items-center justify-center overflow-hidden rounded-[14px] border-2 px-1.5 transition-all"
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
                    <span className="pointer-events-none absolute top-1 left-1.5 rounded bg-black/30 px-1 py-0.2 text-[10px] font-semibold text-white/90 tabular-nums">
                      {index + 1}
                    </span>

                    {widthPx >= 62 && (
                      <span className="pointer-events-none absolute right-1.5 bottom-1 rounded bg-black/25 px-1 text-[9px] font-medium text-white/85 tabular-nums">
                        {duration.toFixed(1).replace('.', ',')}s
                      </span>
                    )}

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

              {/* Live Recording Clip (red, growing in real-time right at the white playhead) */}
              {isAppendingRecording && (
                <div
                  data-testid="live-recording-clip"
                  className="relative flex h-[84px] shrink-0 items-center justify-center overflow-hidden rounded-[14px] border-2 px-1.5"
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
            </div>
          </div>

          {/* Right Spacer = 50% viewport so end of timeline can scroll under center playhead */}
          <div style={{ width: `${halfWidth}px` }} className="shrink-0" />
        </div>
      </div>
      </div>

      {/* Subtle swipe hint + quick jump to 00:00 for beginners */}
      {clips.length > 0 && !isRecording && (
        <div
          className="mt-0.5 flex items-center justify-center gap-2 text-[10px]"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>Wischen zum Spulen · Start an weißer Linie</span>
          {playheadTime > 0.4 && (
            <button
              type="button"
              data-testid="jump-to-start-btn"
              onClick={() => {
                onSeek(0);
                if (scrollRef.current) {
                  ignoreScrollUntilRef.current = performance.now() + 260;
                  lastProgrammaticTargetRef.current = 0;
                  scrollRef.current.scrollTo({ left: 0, behavior: 'smooth' });
                }
              }}
              className="rounded-full px-2 py-0.5 text-[10px] font-semibold transition-colors"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-primary)',
              }}
            >
              ⏮ Anfang
            </button>
          )}
        </div>
      )}
    </div>
  );
};
