import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Music, Plus, Scissors, Star, ZoomIn, ZoomOut, BookmarkPlus, X } from 'lucide-react';
import {
  getClipEffectiveDuration,
  getClipGapBefore,
  hasCustomClipEffects,
  type AudioClip,
  type BackgroundMusic,
  type TimelineBookmark,
} from '../types';

export interface AudioTimelineHandle {
  /** Direct 60fps DOM scroll sync during playback — zero React re-renders! */
  syncPlayheadPosition: (timeSeconds: number) => void;
  /** Direct 60fps live recording width + waveform canvas draw — zero React re-renders! */
  syncLiveRecording: (elapsedSeconds: number, level: number) => void;
  /** Resets live recording canvas for a fresh take */
  resetLiveRecording: () => void;
}

interface AudioTimelineProps {
  clips: AudioClip[];
  music: BackgroundMusic | null;
  selectedClipId: string | null;
  musicSelected: boolean;
  replacingClipId: string | null;
  isRecording: boolean;
  /** Intentional pause in seconds before the currently live-recording clip (when scrolled right past end) */
  pendingGapBefore?: number;
  playheadTime: number;
  isPlaying: boolean;
  targetDuration: number | null;
  canSplitAtPlayhead: boolean;
  bookmarks?: TimelineBookmark[];
  onToggleBookmarkAtPlayhead?: () => void;
  onDeleteBookmark?: (bookmarkId: string) => void;
  onSaveRegionAsProject?: (startSec: number, endSec: number) => void;
  onSelectClip: (clipId: string | null) => void;
  onSelectMusic: () => void;
  onAddMusicClick: () => void;
  onSplitAtPlayhead: () => void;
  onSeek: (timeSeconds: number) => void;
  onUserScrubStart?: () => void;
}

const DEFAULT_PIXELS_PER_SECOND = 48;
const ZOOM_STEPS = [3, 6, 10, 18, 30, 48, 80] as const;
const MIN_CLIP_WIDTH_PX = 20;
const WAVE_BAR_STEP = 4.5;
const WAVE_BAR_WIDTH = 2.6;
const WAVE_HEIGHT_CSS = 58;
const MAX_SVG_COORD_W = 2400;

function pickAutoZoomPxPerSec(totalSec: number): number {
  if (totalSec > 2700) return 3; // 45-90+ min (e.g. 60 min = 10,800px -> effortless swipe!)
  if (totalSec > 1500) return 6; // 25-45 min
  if (totalSec > 600) return 10; // 10-25 min
  if (totalSec > 180) return 18; // 3-10 min
  return DEFAULT_PIXELS_PER_SECOND; // <= 3 min: classic 48px/s
}

function formatRulerTick(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
// Keep backing canvas safely under iOS Safari WebKit's 16,384 device-px limit even on 30-min takes!
const MAX_LIVE_CANVAS_CSS_W = 2880;

function fillRoundedBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const r = Math.min(w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
}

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

interface ClipBlockProps {
  clip: AudioClip;
  index: number;
  widthPx: number;
  duration: number;
  isSelected: boolean;
  isBeingReplaced: boolean;
  isRecording: boolean;
  onSelect: (clipId: string | null) => void;
}

/**
 * Memoized saved clip block with razor-sharp Retina SVG waveform (matches live Retina canvas 1:1!).
 */
const ClipBlock = memo<ClipBlockProps>(
  ({ clip, index, widthPx, duration, isSelected, isBeingReplaced, isRecording, onSelect }) => {
    const innerWidth = Math.max(12, Math.round(widthPx - 12));
    // Cap SVG internal coordinate width at 6000 so even 40-60 min clips never hit WebKit's 32,768px tile limit!
    const svgCoordW = Math.min(innerWidth, MAX_SVG_COORD_W);
    // Single-node SVG <path> with rounded stroke-caps: 1 DOM node even for 40-minute clips!
    const waveformPath = useMemo(() => {
      const barCount = Math.max(4, Math.floor(svgCoordW / WAVE_BAR_STEP));
      const step = svgCoordW / barCount;
      const bars = resamplePeaks(getTrimmedPeaks(clip), barCount);
      const capR = WAVE_BAR_WIDTH / 2;
      let d = '';
      for (let bIdx = 0; bIdx < bars.length; bIdx++) {
        const h = Math.max(4, bars[bIdx] * (WAVE_HEIGHT_CSS * 0.78));
        const x = (bIdx * step + step / 2).toFixed(2);
        const yTop = ((WAVE_HEIGHT_CSS - h) / 2 + capR).toFixed(2);
        const yBot = ((WAVE_HEIGHT_CSS + h) / 2 - capR).toFixed(2);
        d += `M${x} ${yTop}V${yBot}`;
      }
      return d;
    }, [clip.peaks, clip.trimStart, clip.trimEnd, clip.duration, svgCoordW]);

    const isCrimson = isSelected || isBeingReplaced;
    const hasFx = hasCustomClipEffects(clip);

    return (
      <button
        type="button"
        data-testid={`timeline-clip-${index}`}
        onClick={() => {
          if (!isRecording) {
            onSelect(isSelected ? null : clip.id);
          }
        }}
        aria-label={`Audioabschnitt ${index + 1}, ${duration.toFixed(1)} Sekunden`}
        aria-pressed={isSelected}
        className="group relative mr-[2px] flex h-[74px] shrink-0 items-center justify-center overflow-hidden rounded-[13px] border-2 px-1.5"
        style={{
          width: `${widthPx - 2}px`,
          backgroundColor: isCrimson ? 'var(--clip-red)' : 'var(--clip-teal)',
          borderColor: isSelected
            ? '#ffffff'
            : isCrimson
              ? 'var(--clip-red-border)'
              : 'var(--clip-teal-border)',
          boxShadow: isSelected ? '0 0 0 2px rgba(240, 50, 75, 0.35)' : 'none',
          contain: widthPx > 1800 ? 'layout style' : 'layout style paint',
        }}
      >
        <span className="pointer-events-none absolute top-1 left-1.5 z-10 flex items-center gap-1 rounded bg-black/30 px-1 py-0.2 text-[10px] font-semibold text-white/90 tabular-nums">
          {isBeingReplaced && isRecording ? (
            <>
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
              <span>REC</span>
            </>
          ) : (
            index + 1
          )}
        </span>

        {hasFx && (
          <span
            data-testid={`timeline-clip-fx-${index}`}
            className="pointer-events-none absolute top-1 right-1.5 z-10 rounded px-1 py-0.2 text-[9px] font-bold tracking-wide text-white"
            style={{ backgroundColor: 'rgba(240, 50, 75, 0.88)' }}
          >
            FX
          </span>
        )}

        {widthPx >= 62 && (
          <span className="pointer-events-none absolute right-1.5 bottom-1 z-10 rounded bg-black/25 px-1 text-[9px] font-medium text-white/85 tabular-nums">
            {duration.toFixed(1).replace('.', ',')}s
          </span>
        )}

        <svg
          width="100%"
          height={WAVE_HEIGHT_CSS}
          viewBox={`0 0 ${svgCoordW} ${WAVE_HEIGHT_CSS}`}
          preserveAspectRatio="none"
          className="pointer-events-none block"
          aria-hidden="true"
        >
          <path
            d={waveformPath}
            stroke="rgba(255, 255, 255, 0.92)"
            strokeWidth={WAVE_BAR_WIDTH}
            strokeLinecap="round"
            fill="none"
          />
        </svg>
      </button>
    );
  },
);
ClipBlock.displayName = 'ClipBlock';

export const AudioTimeline = forwardRef<AudioTimelineHandle, AudioTimelineProps>(
  (
    {
      clips,
      music,
      selectedClipId,
      musicSelected,
      replacingClipId,
      isRecording,
      pendingGapBefore = 0,
      playheadTime,
      isPlaying,
      targetDuration,
      canSplitAtPlayhead,
      bookmarks = [],
      onToggleBookmarkAtPlayhead,
      onDeleteBookmark,
      onSaveRegionAsProject,
      onSelectClip,
      onSelectMusic,
      onAddMusicClick,
      onSplitAtPlayhead,
      onSeek,
      onUserScrubStart,
    },
    ref,
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const liveClipElRef = useRef<HTMLDivElement | null>(null);
    const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
    // Slot-indexed peaks anchored strictly from the LEFT edge -> 0.00px wobble at 60/120fps!
    const liveSlotPeaksRef = useRef<number[]>([]);
    const liveCanvasCapacityRef = useRef(0);
    const liveWindowOffsetRef = useRef(0);
    const liveLastDrawnSlotRef = useRef(-1);

    const [containerWidth, setContainerWidth] = useState(360);
    const [manualZoomPx, setManualZoomPx] = useState<number | null>(null);
    const [partStartSec, setPartStartSec] = useState<number | null>(null);
    const [partEndSec, setPartEndSec] = useState<number | null>(null);

    const rawTotalSec = useMemo(
      () => clips.reduce((s, c) => s + getClipGapBefore(c) + getClipEffectiveDuration(c), 0),
      [clips],
    );
    const pxPerSec = manualZoomPx ?? pickAutoZoomPxPerSec(rawTotalSec);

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
        const gapSec = getClipGapBefore(clip);
        const gapPx = gapSec * pxPerSec;
        const duration = getClipEffectiveDuration(clip);
        const widthPx = Math.max(MIN_CLIP_WIDTH_PX, duration * pxPerSec);
        const gapStartSec = cursorSec;
        const gapLeftPx = cursorPx;
        const startSec = cursorSec + gapSec;
        const leftPx = cursorPx + gapPx;
        const item = {
          clip,
          index,
          gapSec,
          gapPx,
          gapStartSec,
          gapLeftPx,
          startSec,
          endSec: startSec + duration,
          duration,
          leftPx,
          widthPx,
        };
        cursorSec = startSec + duration;
        cursorPx = leftPx + widthPx;
        return item;
      });
    }, [clips, pxPerSec]);

    const savedDuration = clipLayouts.length > 0 ? clipLayouts[clipLayouts.length - 1].endSec : 0;
    const savedWidthPx =
      clipLayouts.length > 0
        ? clipLayouts[clipLayouts.length - 1].leftPx + clipLayouts[clipLayouts.length - 1].widthPx
        : 0;

    const isAppendingRecording = isRecording && !replacingClipId;
    const pendingGapPx = Math.max(0, pendingGapBefore) * pxPerSec;

    const rulerMaxSeconds = Math.max(
      20,
      targetDuration ? Math.ceil(targetDuration / 5) * 5 + 10 : 25,
      Math.ceil((Math.max(savedDuration, playheadTime) + 30) / 5) * 5,
    );

    const contentWidthPx = Math.max(rulerMaxSeconds * pxPerSec, savedWidthPx + 320);

    const timeToX = useCallback(
      (timeSec: number): number => {
        if (timeSec <= 0) return 0;
        if (clipLayouts.length === 0) return timeSec * pxPerSec;
        for (const item of clipLayouts) {
          if (item.gapSec > 0 && timeSec < item.startSec) {
            const frac = (timeSec - item.gapStartSec) / item.gapSec;
            return item.gapLeftPx + frac * item.gapPx;
          }
          if (timeSec <= item.endSec) {
            const frac = item.duration > 0 ? (timeSec - item.startSec) / item.duration : 0;
            return item.leftPx + frac * item.widthPx;
          }
        }
        // Allow playhead smoothly into empty space right of the last clip (for recording with a pause!)
        return savedWidthPx + (timeSec - savedDuration) * pxPerSec;
      },
      [clipLayouts, savedWidthPx, savedDuration, pxPerSec],
    );

    const xToTime = useCallback(
      (xPx: number): number => {
        if (xPx <= 0) return 0;
        if (clipLayouts.length === 0) return Math.min(rulerMaxSeconds, xPx / pxPerSec);
        if (xPx >= savedWidthPx) {
          return Math.min(rulerMaxSeconds, savedDuration + (xPx - savedWidthPx) / pxPerSec);
        }
        for (const item of clipLayouts) {
          if (item.gapPx > 0 && xPx < item.leftPx) {
            const frac = Math.max(0, Math.min(1, (xPx - item.gapLeftPx) / item.gapPx));
            return item.gapStartSec + frac * item.gapSec;
          }
          if (xPx <= item.leftPx + item.widthPx) {
            const frac = Math.max(0, Math.min(1, (xPx - item.leftPx) / item.widthPx));
            return item.startSec + frac * item.duration;
          }
        }
        return savedDuration;
      },
      [clipLayouts, savedWidthPx, savedDuration, rulerMaxSeconds, pxPerSec],
    );

    // Expose direct 60fps DOM manipulation methods — ZERO React re-renders during playback & recording!
    useImperativeHandle(
      ref,
      () => ({
        syncPlayheadPosition(timeSeconds: number) {
          const el = scrollRef.current;
          if (!el) return;
          const targetScroll = Math.max(0, Math.round(timeToX(timeSeconds)));
          if (Math.abs(el.scrollLeft - targetScroll) < 1) return;
          ignoreScrollUntilRef.current = performance.now() + 180;
          lastProgrammaticTargetRef.current = targetScroll;
          el.scrollLeft = targetScroll;
        },
        syncLiveRecording(elapsedSeconds: number, level: number) {
          const widthPx = Math.max(24, elapsedSeconds * DEFAULT_PIXELS_PER_SECOND);
          if (liveClipElRef.current) {
            liveClipElRef.current.style.width = `${widthPx.toFixed(2)}px`;
          }

          // Anchor each bar permanently to its exact fixed X slot (x = slot * WAVE_BAR_STEP)
          // -> completed bars NEVER shift, shake, or wobble!
          const innerWidth = Math.max(12, widthPx - 12);
          const currentSlot = Math.max(0, Math.floor(innerWidth / WAVE_BAR_STEP));
          const slots = liveSlotPeaksRef.current;

          // Fill any skipped slots smoothly if a frame dropped
          while (slots.length <= currentSlot) {
            const prev = slots.length > 0 ? slots[slots.length - 1] : 0.08;
            slots.push(Math.max(0.06, prev * 0.7 + level * 0.3));
          }
          // Smoothly animate the leading active bar in real time at 60/120fps
          slots[currentSlot] = Math.max(
            slots[currentSlot] * 0.5 + level * 0.5,
            Math.min(1, level),
          );

          const canvas = liveCanvasRef.current;
          if (canvas) {
            const dpr = Math.min(3, window.devicePixelRatio || 2);
            // Slide a bounded 2880px Retina window on multi-minute takes so we NEVER hit iOS Safari's 16,384px canvas limit!
            const windowOffsetCss =
              innerWidth > MAX_LIVE_CANVAS_CSS_W - 256
                ? Math.floor((innerWidth - (MAX_LIVE_CANVAS_CSS_W - 576)) / 320) * 320
                : 0;
            const localNeededW = Math.min(
              MAX_LIVE_CANVAS_CSS_W,
              Math.max(320, Math.ceil((innerWidth - windowOffsetCss + 64) / 320) * 320),
            );
            const resized = localNeededW !== liveCanvasCapacityRef.current;
            const windowShifted = windowOffsetCss !== liveWindowOffsetRef.current;

            if (resized) {
              liveCanvasCapacityRef.current = localNeededW;
              canvas.width = Math.round(localNeededW * dpr);
              canvas.height = Math.round(WAVE_HEIGHT_CSS * dpr);
              canvas.style.width = `${localNeededW}px`;
              canvas.style.height = `${WAVE_HEIGHT_CSS}px`;
            }
            if (windowShifted) {
              liveWindowOffsetRef.current = windowOffsetCss;
              canvas.style.transform = `translateX(${windowOffsetCss}px)`;
            }

            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

              const drawBar = (slotIdx: number, isLeading: boolean) => {
                const localSlotX = slotIdx * WAVE_BAR_STEP - windowOffsetCss;
                if (localSlotX + WAVE_BAR_STEP < 0 || localSlotX > localNeededW) return;
                const peak = Math.max(0.1, Math.min(1, slots[slotIdx] ?? 0.12));
                const barH = Math.max(6, peak * (WAVE_HEIGHT_CSS * 0.86));
                const x = localSlotX + (WAVE_BAR_STEP - WAVE_BAR_WIDTH) / 2;
                const y = (WAVE_HEIGHT_CSS - barH) / 2;
                ctx.clearRect(localSlotX - 0.5, 0, WAVE_BAR_STEP + 1, WAVE_HEIGHT_CSS);
                ctx.fillStyle = isLeading ? '#ffffff' : 'rgba(255, 255, 255, 0.92)';
                fillRoundedBar(ctx, x, y, WAVE_BAR_WIDTH, barH);
              };

              if (resized || windowShifted || liveLastDrawnSlotRef.current < 0) {
                ctx.clearRect(0, 0, localNeededW, WAVE_HEIGHT_CSS);
                const firstVisibleSlot = Math.max(0, Math.floor(windowOffsetCss / WAVE_BAR_STEP));
                for (let s = firstVisibleSlot; s <= currentSlot; s++) {
                  drawBar(s, s === currentSlot);
                }
              } else {
                // Redraw only the previous slot (to finalize it) + the active leading slot -> blazing 120fps!
                const fromSlot = Math.max(0, liveLastDrawnSlotRef.current);
                for (let s = fromSlot; s <= currentSlot; s++) {
                  drawBar(s, s === currentSlot);
                }
              }
              liveLastDrawnSlotRef.current = currentSlot;
            }
          }

          if (scrollRef.current && !replacingClipId) {
            const targetScroll = Math.max(0, savedWidthPx + pendingGapPx + widthPx);
            ignoreScrollUntilRef.current = performance.now() + 180;
            lastProgrammaticTargetRef.current = targetScroll;
            scrollRef.current.scrollLeft = targetScroll;
          }
        },
        resetLiveRecording() {
          liveSlotPeaksRef.current = [];
          liveCanvasCapacityRef.current = 0;
          liveWindowOffsetRef.current = 0;
          liveLastDrawnSlotRef.current = -1;
          if (liveCanvasRef.current) {
            liveCanvasRef.current.style.transform = 'translateX(0px)';
          }
          if (liveClipElRef.current) {
            liveClipElRef.current.style.width = '24px';
          }
        },
      }),
      [timeToX, savedWidthPx, pendingGapPx, replacingClipId],
    );

    // Sync scrollLeft when idle playhead changes (e.g. after clip record, undo, load, jump-to-start)
    const playheadX = timeToX(playheadTime);
    useEffect(() => {
      const el = scrollRef.current;
      if (!el || isPlaying || isRecording) return;
      if (userTouchingRef.current) return;

      const targetScroll = Math.max(0, Math.round(playheadX));
      if (Math.abs(el.scrollLeft - targetScroll) <= 2) return;

      ignoreScrollUntilRef.current = performance.now() + 180;
      lastProgrammaticTargetRef.current = targetScroll;
      el.scrollLeft = targetScroll;
    }, [playheadX, isPlaying, isRecording, halfWidth]);

    const handleScroll = () => {
      const el = scrollRef.current;
      if (!el || isRecording || isPlaying) return;
      if (
        !userTouchingRef.current &&
        performance.now() < ignoreScrollUntilRef.current &&
        lastProgrammaticTargetRef.current !== null &&
        Math.abs(el.scrollLeft - lastProgrammaticTargetRef.current) <= 3
      ) {
        return;
      }
      if (clipLayouts.length === 0) return;
      const maxScrollX = Math.min(contentWidthPx, savedWidthPx + 15 * pxPerSec);
      const clampedX = Math.max(0, Math.min(maxScrollX, el.scrollLeft));
      onSeek(xToTime(clampedX));
    };

    const handleRulerTap = (e: React.MouseEvent<HTMLDivElement>) => {
      if (isRecording || clipLayouts.length === 0) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const maxTapX = Math.min(contentWidthPx, savedWidthPx + 15 * pxPerSec);
      const clickX = Math.max(0, Math.min(maxTapX, e.clientX - rect.left));
      const nextSec = xToTime(clickX);
      onSeek(nextSec);
      if (scrollRef.current) {
        ignoreScrollUntilRef.current = performance.now() + 240;
        lastProgrammaticTargetRef.current = clickX;
        scrollRef.current.scrollTo({ left: clickX, behavior: 'smooth' });
      }
    };

    const tickStep = pxPerSec >= 30 ? 5 : pxPerSec >= 15 ? 15 : pxPerSec >= 8 ? 30 : pxPerSec >= 5 ? 60 : 120;
    const ticks = useMemo(() => {
      const arr: number[] = [];
      for (let s = 0; s <= rulerMaxSeconds; s += tickStep) arr.push(s);
      return arr;
    }, [rulerMaxSeconds, tickStep]);

    const musicTrackWidthPx = Math.max(110, savedWidthPx || 160);

    return (
      <div ref={containerRef} className="w-full select-none">
        {/* 2-Track Timeline Viewport with Fixed Center Playhead */}
        <div className="relative w-full">
          {(clips.length > 0 || isRecording) && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-4 bottom-1 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center"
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

          {/* Smooth 60fps Horizontally Scrollable 2-Track Area */}
          <div
            ref={scrollRef}
            data-testid="timeline-scroll-container"
            onScroll={handleScroll}
            onPointerDown={() => {
              userTouchingRef.current = true;
              if (isPlaying) onUserScrubStart?.();
            }}
            onPointerUp={() => {
              userTouchingRef.current = false;
            }}
            onPointerCancel={() => {
              userTouchingRef.current = false;
            }}
            onTouchStart={() => {
              userTouchingRef.current = true;
              if (isPlaying) onUserScrubStart?.();
            }}
            onTouchEnd={() => {
              userTouchingRef.current = false;
            }}
            className="timeline-scroll relative w-full overflow-x-auto pb-1.5 pt-1"
            style={{ WebkitOverflowScrolling: 'touch', willChange: 'scroll-position' }}
          >
            <div
              className="relative flex"
              style={{ width: `${halfWidth + contentWidthPx + halfWidth}px` }}
            >
              <div style={{ width: `${halfWidth}px` }} className="shrink-0" />

              <div className="relative shrink-0" style={{ width: `${contentWidthPx}px` }}>
                {/* Time Ruler */}
                <div
                  onClick={handleRulerTap}
                  className="relative mb-1.5 h-6 cursor-pointer"
                  role="slider"
                  aria-label="Zeitachse"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(savedDuration * 10) / 10}
                  aria-valuenow={Math.round(playheadTime * 10) / 10}
                  tabIndex={0}
                >
                  {ticks.map((sec) => {
                    const x = sec * pxPerSec;
                    const isTargetMark = targetDuration !== null && sec === targetDuration;
                    return (
                      <div
                        key={sec}
                        className="absolute top-0 flex flex-col items-start"
                        style={{ left: `${x}px` }}
                      >
                        <span
                          className="text-[10px] font-medium tabular-nums"
                          style={{
                            color: isTargetMark ? 'var(--accent-red)' : 'var(--text-muted)',
                          }}
                        >
                          {formatRulerTick(sec)}
                        </span>
                        <div
                          className="mt-0.5 h-2 w-[1.5px] rounded-full"
                          style={{
                            backgroundColor: isTargetMark
                              ? 'var(--accent-red)'
                              : 'var(--border-strong)',
                          }}
                        />
                      </div>
                    );
                  })}

                  {/* Starred Favorite Points on Timeline Ruler */}
                  {bookmarks.map((bm) => {
                    const bx = timeToX(bm.time);
                    return (
                      <button
                        key={bm.id}
                        type="button"
                        data-testid={`timeline-bookmark-${bm.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSeek(bm.time);
                          if (scrollRef.current) {
                            ignoreScrollUntilRef.current = performance.now() + 260;
                            lastProgrammaticTargetRef.current = bx;
                            scrollRef.current.scrollTo({ left: bx, behavior: 'smooth' });
                          }
                        }}
                        title={`Favorit bei ${formatRulerTick(Math.round(bm.time))}`}
                        className="absolute top-0 z-10 flex -translate-x-1/2 flex-col items-center"
                        style={{ left: `${bx}px` }}
                      >
                        <Star size={12} fill="#f5b82e" color="#f5b82e" />
                        <span
                          className="mt-0.5 h-3 w-[2px] rounded-full"
                          style={{ backgroundColor: '#f5b82e' }}
                        />
                      </button>
                    );
                  })}
                </div>

                {/* Highlighted Partial-Save Region Overlay */}
                {partStartSec !== null && partEndSec !== null && partEndSec > partStartSec + 0.1 && (
                  <div
                    className="pointer-events-none absolute top-6 bottom-9 z-10 rounded-xl border-2"
                    style={{
                      left: `${timeToX(partStartSec)}px`,
                      width: `${Math.max(8, timeToX(partEndSec) - timeToX(partStartSec))}px`,
                      backgroundColor: 'rgba(245, 184, 46, 0.16)',
                      borderColor: '#f5b82e',
                    }}
                  />
                )}

                {/* SPUR 1: Voiceover Clips Track */}
                <div
                  className="relative flex h-[78px] items-center"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) onSelectClip(null);
                  }}
                >
                  {targetDuration !== null && targetDuration > 0 && (
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed opacity-45"
                      style={{
                        left: `${targetDuration * pxPerSec}px`,
                        borderColor: 'var(--accent-red)',
                      }}
                    />
                  )}

                  {clips.length === 0 && !isRecording && (
                    <div
                      className="flex h-[72px] w-[280px] -translate-x-1/2 items-center justify-center rounded-2xl border border-dashed px-4 text-center text-xs"
                      style={{
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-muted)',
                        backgroundColor: 'var(--bg-card)',
                      }}
                    >
                      <p className="m-0 leading-relaxed">
                        Tippe unten auf{' '}
                        <strong className="font-semibold text-[var(--text-primary)]">
                          Aufnehmen
                        </strong>{' '}
                        oder importiere Audio oben.
                      </p>
                    </div>
                  )}

                  {clipLayouts.map(({ clip, index, widthPx, duration, gapSec, gapPx }) => (
                    <React.Fragment key={clip.id}>
                      {gapPx > 1 && (
                        <button
                          type="button"
                          data-testid={`timeline-gap-${index}`}
                          onClick={() => {
                            if (!isRecording) onSelectClip(clip.id);
                          }}
                          className="relative flex h-[54px] shrink-0 items-center justify-center rounded-xl border border-dashed transition-colors"
                          style={{
                            width: `${gapPx}px`,
                            borderColor:
                              clip.id === selectedClipId
                                ? 'var(--accent-red)'
                                : 'var(--border-strong)',
                            backgroundColor: 'rgba(255, 255, 255, 0.025)',
                          }}
                          title={`Stille Pause: ${gapSec.toFixed(1)}s (antippen zum Anpassen)`}
                        >
                          {gapPx >= 34 && (
                            <span
                              className="rounded px-1 text-[9px] font-medium tabular-nums"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              +{gapSec.toFixed(1).replace('.', ',')}s
                            </span>
                          )}
                        </button>
                      )}
                      <ClipBlock
                        clip={clip}
                        index={index}
                        widthPx={widthPx}
                        duration={duration}
                        isSelected={clip.id === selectedClipId}
                        isBeingReplaced={clip.id === replacingClipId}
                        isRecording={isRecording}
                        onSelect={onSelectClip}
                      />
                    </React.Fragment>
                  ))}

                  {/* Optional pause spacer when recording after scrolling right past the last clip */}
                  {isAppendingRecording && pendingGapPx > 1 && (
                    <div
                      className="flex h-[54px] shrink-0 items-center justify-center rounded-xl border border-dashed"
                      style={{
                        width: `${pendingGapPx}px`,
                        borderColor: 'rgba(240, 50, 75, 0.4)',
                        backgroundColor: 'rgba(240, 50, 75, 0.05)',
                      }}
                    >
                      {pendingGapPx >= 34 && (
                        <span
                          className="rounded px-1 text-[9px] font-medium tabular-nums"
                          style={{ color: 'var(--accent-red)' }}
                        >
                          +{pendingGapBefore.toFixed(1).replace('.', ',')}s
                        </span>
                      )}
                    </div>
                  )}

                  {/* 60/120fps HiDPI Retina Canvas-Driven Live Recording Clip (anchored left -> zero wobble!) */}
                  {isAppendingRecording && (
                    <div
                      ref={liveClipElRef}
                      data-testid="live-recording-clip"
                      className="relative flex h-[74px] shrink-0 items-center justify-start overflow-hidden rounded-[13px] border-2 px-1.5"
                      style={{
                        width: '24px',
                        backgroundColor: 'var(--clip-red)',
                        borderColor: 'var(--clip-red-border)',
                        willChange: 'width',
                      }}
                    >
                      <span className="pointer-events-none absolute top-1 left-1.5 z-10 flex items-center gap-1 rounded bg-black/35 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                        REC
                      </span>
                      <canvas
                        ref={liveCanvasRef}
                        className="block shrink-0"
                        style={{ height: `${WAVE_HEIGHT_CSS}px` }}
                      />
                    </div>
                  )}
                </div>

                {/* SPUR 2: Background Music Track (CapCut-Style!) */}
                <div className="mt-1.5 flex h-[34px] items-center">
                  {music ? (
                    <button
                      type="button"
                      data-testid="timeline-music-track"
                      onClick={() => {
                        if (!isRecording) onSelectMusic();
                      }}
                      className="flex h-[32px] items-center justify-between gap-2 overflow-hidden rounded-xl border-2 px-2.5 text-left text-xs text-white transition-all"
                      style={{
                        width: `${musicTrackWidthPx}px`,
                        backgroundColor: '#4338ca',
                        borderColor: musicSelected ? '#ffffff' : '#6366f1',
                        boxShadow: musicSelected ? '0 0 0 2px rgba(99, 102, 241, 0.45)' : 'none',
                      }}
                    >
                      <span className="sticky left-2 flex min-w-0 items-center gap-1.5 truncate font-medium">
                        <Music size={12} className="shrink-0" />
                        <span className="truncate">{music.name}</span>
                      </span>
                      <span className="shrink-0 rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                        {Math.round(music.volume * 100)}%
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="add-music-btn"
                      disabled={isRecording}
                      onClick={onAddMusicClick}
                      className={`flex h-[30px] items-center gap-1.5 rounded-xl border border-dashed px-3 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                        clips.length === 0 ? '-translate-x-1/2' : ''
                      }`}
                      style={{
                        borderColor: 'var(--border-strong)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <Plus size={13} />
                      <Music size={12} />
                      <span>Musik hinzufügen</span>
                    </button>
                  )}
                </div>
              </div>

              <div style={{ width: `${halfWidth}px` }} className="shrink-0" />
            </div>
          </div>
        </div>

        {/* Clean Single-Row Scrollable Utility Pill Strip */}
        {clips.length > 0 && !isRecording && (
          <div
            className="timeline-scroll mt-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px]"
            style={{ color: 'var(--text-muted)', WebkitOverflowScrolling: 'touch' }}
          >
            {playheadTime > 0.35 && (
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
                className="flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold transition-colors"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                }}
              >
                ⏮ Anfang
              </button>
            )}

            {canSplitAtPlayhead && (
              <button
                type="button"
                data-testid="split-clip-btn"
                onClick={onSplitAtPlayhead}
                className="flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold text-white transition-transform active:scale-95"
                style={{ backgroundColor: 'var(--clip-teal)' }}
              >
                <Scissors size={12} />
                <span>Teilen</span>
              </button>
            )}

            {onToggleBookmarkAtPlayhead && (
              <button
                type="button"
                data-testid="toggle-bookmark-btn"
                onClick={onToggleBookmarkAtPlayhead}
                className="flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-transform active:scale-95"
                style={{
                  backgroundColor: bookmarks.some((b) => Math.abs(b.time - playheadTime) < 0.75)
                    ? 'rgba(245, 184, 46, 0.25)'
                    : 'var(--bg-elevated)',
                  color: bookmarks.some((b) => Math.abs(b.time - playheadTime) < 0.75)
                    ? '#f5b82e'
                    : 'var(--text-primary)',
                }}
                title="Favoriten-Stern an aktueller Stelle setzen oder entfernen"
              >
                <Star
                  size={12}
                  fill={
                    bookmarks.some((b) => Math.abs(b.time - playheadTime) < 0.75)
                      ? '#f5b82e'
                      : 'none'
                  }
                  color="#f5b82e"
                />
                <span>Favorit</span>
              </button>
            )}

            {onSaveRegionAsProject && savedDuration > 0.3 && (
              <button
                type="button"
                data-testid="mark-part-btn"
                onClick={() => {
                  const clamped = Math.max(0, Math.min(savedDuration, playheadTime));
                  if (partStartSec === null) {
                    setPartStartSec(clamped);
                    setPartEndSec(Math.min(savedDuration, clamped + Math.min(15, savedDuration - clamped)));
                  } else if (partEndSec === null || Math.abs(clamped - partStartSec) < 0.2) {
                    setPartStartSec(null);
                    setPartEndSec(null);
                  } else if (clamped < partStartSec) {
                    setPartEndSec(partStartSec);
                    setPartStartSec(clamped);
                  } else {
                    setPartEndSec(clamped);
                  }
                }}
                className="flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-transform active:scale-95"
                style={{
                  backgroundColor:
                    partStartSec !== null ? 'rgba(245, 184, 46, 0.22)' : 'var(--bg-elevated)',
                  color: partStartSec !== null ? '#f5b82e' : 'var(--text-primary)',
                }}
                title="Start- und Endpunkt für Teil-Speicherung setzen"
              >
                <BookmarkPlus size={12} />
                <span>{partStartSec === null ? 'Teil' : 'Ende hier'}</span>
              </button>
            )}

            {(savedDuration > 25 || manualZoomPx !== null) && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  aria-label="Timeline herauszoomen"
                  title="Herauszoomen (Übersicht für lange Aufnahmen)"
                  disabled={pxPerSec <= ZOOM_STEPS[0]}
                  onClick={() => {
                    const next = [...ZOOM_STEPS].reverse().find((z) => z < pxPerSec) ?? ZOOM_STEPS[0];
                    setManualZoomPx(next);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-full disabled:opacity-35"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
                >
                  <ZoomOut size={12} />
                </button>
                <button
                  type="button"
                  aria-label="Timeline hineinzoomen"
                  title="Hineinzoomen (Feinschnitt)"
                  disabled={pxPerSec >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                  onClick={() => {
                    const next = ZOOM_STEPS.find((z) => z > pxPerSec) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
                    setManualZoomPx(next);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-full disabled:opacity-35"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
                >
                  <ZoomIn size={12} />
                </button>
              </div>
            )}

            {playheadTime > savedDuration + 0.15 && (
              <>
                <span
                  data-testid="pending-gap-badge"
                  className="flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold tabular-nums"
                  style={{
                    backgroundColor: 'rgba(240, 50, 75, 0.16)',
                    color: 'var(--accent-red)',
                  }}
                >
                  +{(playheadTime - savedDuration).toFixed(1).replace('.', ',')}s Pause
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onSeek(savedDuration);
                    if (scrollRef.current) {
                      ignoreScrollUntilRef.current = performance.now() + 260;
                      lastProgrammaticTargetRef.current = savedWidthPx;
                      scrollRef.current.scrollTo({ left: savedWidthPx, behavior: 'smooth' });
                    }
                  }}
                  className="flex h-7 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  ↩ Ende
                </button>
              </>
            )}
          </div>
        )}

        {/* Partial-Save Confirm Strip when a region [start .. end] is marked */}
        {partStartSec !== null &&
          partEndSec !== null &&
          partEndSec > partStartSec + 0.1 &&
          onSaveRegionAsProject &&
          !isRecording && (
            <div
              data-testid="save-part-bar"
              className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px]"
              style={{
                backgroundColor: 'rgba(245, 184, 46, 0.12)',
                borderColor: 'rgba(245, 184, 46, 0.45)',
              }}
            >
              <span className="font-medium tabular-nums" style={{ color: '#f5b82e' }}>
                Teil: {formatRulerTick(Math.round(partStartSec))} – {formatRulerTick(Math.round(partEndSec))} (
                {(partEndSec - partStartSec).toFixed(1).replace('.', ',')}s)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="confirm-save-part-btn"
                  onClick={() => {
                    onSaveRegionAsProject(partStartSec, partEndSec);
                    setPartStartSec(null);
                    setPartEndSec(null);
                  }}
                  className="rounded-lg px-2.5 py-1 text-[11px] font-semibold text-black"
                  style={{ backgroundColor: '#f5b82e' }}
                >
                  Nur Teil speichern
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPartStartSec(null);
                    setPartEndSec(null);
                  }}
                  aria-label="Markierung abbrechen"
                  className="flex h-6 w-6 items-center justify-center rounded-lg"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

        {/* Starred Favorite Points Quick-Jump Strip */}
        {bookmarks.length > 0 && !isRecording && (
          <div
            data-testid="bookmarks-strip"
            className="timeline-scroll mt-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5"
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            {bookmarks.map((bm) => (
              <div
                key={bm.id}
                className="flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums"
                style={{
                  backgroundColor: 'rgba(245, 184, 46, 0.12)',
                  borderColor: 'rgba(245, 184, 46, 0.35)',
                  color: '#f5b82e',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSeek(bm.time);
                    const bx = timeToX(bm.time);
                    if (scrollRef.current) {
                      ignoreScrollUntilRef.current = performance.now() + 260;
                      lastProgrammaticTargetRef.current = bx;
                      scrollRef.current.scrollTo({ left: bx, behavior: 'smooth' });
                    }
                  }}
                  className="flex items-center gap-1"
                >
                  <Star size={10} fill="#f5b82e" color="#f5b82e" />
                  <span>{formatRulerTick(Math.round(bm.time))}</span>
                </button>
                {onSaveRegionAsProject && (
                  <button
                    type="button"
                    title="Kleinen Ausschnitt ab diesem Stern speichern"
                    onClick={() => {
                      const s = Math.max(0, bm.time - 2);
                      const e = Math.min(savedDuration, bm.time + 15);
                      if (e > s + 0.2) {
                        setPartStartSec(s);
                        setPartEndSec(e);
                      }
                    }}
                    className="ml-0.5 rounded px-1 text-[9px] underline opacity-85"
                  >
                    Teil
                  </button>
                )}
                {onDeleteBookmark && (
                  <button
                    type="button"
                    onClick={() => onDeleteBookmark(bm.id)}
                    aria-label="Favorit entfernen"
                    className="ml-0.5 opacity-70 hover:opacity-100"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  },
);
AudioTimeline.displayName = 'AudioTimeline';
