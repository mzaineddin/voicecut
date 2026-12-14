import React, { useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { triggerHaptic } from '../utils/device';

interface TrimWheelProps {
  label: string;
  value: number;
  min: number;
  max: number;
  accentColor?: string;
  testId?: string;
  ariaLabel: string;
  onChange: (nextSeconds: number) => void;
}

// 180px per second -> 1.8px per 0.01s (10ms) for surgical slow-turn precision!
const PX_PER_SECOND = 180;
const TOOTH_STEP_SEC = 0.05; // 1 gear tooth every 50ms
const TOOTH_STEP_PX = TOOTH_STEP_SEC * PX_PER_SECOND; // 9px between teeth

/**
 * Tactile 3D Precision Jog-Wheel (Zahnrad-Rad) for surgical 0.01s audio trimming on mobile.
 * Drag slowly left/right to turn the gear teeth 1:1 with your thumb, or tap − / + for 0.05s nudges.
 */
export const TrimWheel: React.FC<TrimWheelProps> = ({
  label,
  value,
  min,
  max,
  accentColor = 'var(--clip-teal-border)',
  testId,
  ariaLabel,
  onChange,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
    lastNotch: number;
  } | null>(null);

  const clampVal = (v: number) => {
    const clamped = Math.max(min, Math.min(max, v));
    return Number(clamped.toFixed(2));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startValue: value,
      lastNotch: Math.round(value / TOOTH_STEP_SEC),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.preventDefault();

    const dx = e.clientX - drag.startX;
    // 1:1 finger tracking: dragging right turns the wheel right & increases seconds smoothly
    const next = clampVal(drag.startValue + dx / PX_PER_SECOND);
    const notch = Math.round(next / TOOTH_STEP_SEC);
    if (notch !== drag.lastNotch) {
      drag.lastNotch = notch;
      triggerHaptic(4);
    }
    if (next !== value) {
      onChange(next);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const nudge = (delta: number) => {
    const next = clampVal(value + delta);
    if (next !== value) {
      triggerHaptic(6);
      onChange(next);
    }
  };

  // Render 37 visible gear teeth centered around the current value (1:1 visual wheel rotation)
  const centerIndex = Math.round(value / TOOTH_STEP_SEC);
  const fracOffsetPx = (value / TOOTH_STEP_SEC - centerIndex) * TOOTH_STEP_PX;
  const halfTeeth = 18;
  const teeth: Array<{ idx: number; offsetPx: number; isMajor: boolean; isMedium: boolean }> = [];
  for (let d = -halfTeeth; d <= halfTeeth; d++) {
    const idx = centerIndex + d;
    const offsetPx = d * TOOTH_STEP_PX + fracOffsetPx;
    const isMajor = idx % 10 === 0; // every 0.50s
    const isMedium = !isMajor && idx % 5 === 0; // every 0.25s
    teeth.push({ idx, offsetPx, isMajor, isMedium });
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        <span
          className="rounded-md px-1.5 py-0.5 font-semibold tabular-nums"
          style={{
            backgroundColor: isDragging ? 'rgba(44, 156, 144, 0.2)' : 'var(--bg-elevated)',
            color: isDragging ? accentColor : 'var(--text-primary)',
          }}
        >
          {value.toFixed(2).replace('.', ',')}s
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => nudge(-0.05)}
          disabled={value <= min + 0.001}
          aria-label={`${label} 0,05 Sekunden zurück`}
          className="flex h-10 w-9 shrink-0 items-center justify-center rounded-xl border transition-transform active:scale-92 disabled:opacity-30"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <Minus size={14} />
        </button>

        {/* Tactile 3D Precision Gear Wheel */}
        <div
          role="slider"
          tabIndex={0}
          data-drag-coalesce="true"
          data-testid={testId}
          aria-label={ariaLabel}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              nudge(-0.01);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              nudge(0.01);
            }
          }}
          className="relative h-10 min-w-0 flex-1 cursor-grab select-none overflow-hidden rounded-xl border active:cursor-grabbing"
          style={{
            touchAction: 'none',
            backgroundColor: 'var(--bg-app)',
            borderColor: isDragging ? accentColor : 'var(--border-strong)',
            boxShadow: isDragging
              ? `0 0 0 1px ${accentColor}, inset 0 2px 8px rgba(0,0,0,0.45)`
              : 'inset 0 2px 8px rgba(0,0,0,0.4)',
          }}
        >
          {/* Moving gear teeth */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {teeth.map(({ idx, offsetPx, isMajor, isMedium }) => {
              const toothSec = idx * TOOTH_STEP_SEC;
              const outOfBounds = toothSec < min - 0.001 || toothSec > max + 0.001;
              return (
                <span
                  key={idx}
                  className="absolute rounded-full"
                  style={{
                    transform: `translateX(${offsetPx.toFixed(1)}px)`,
                    width: isMajor ? '2.5px' : isMedium ? '2px' : '1.5px',
                    height: isMajor ? '22px' : isMedium ? '15px' : '10px',
                    backgroundColor: outOfBounds
                      ? 'rgba(255,255,255,0.08)'
                      : isMajor
                        ? accentColor
                        : isMedium
                          ? 'var(--text-secondary)'
                          : 'var(--border-strong)',
                    opacity: outOfBounds ? 0.35 : isMajor ? 0.95 : 0.75,
                  }}
                />
              );
            })}
          </div>

          {/* 3D cylindrical left/right shading vignette */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(90deg, rgba(0,0,0,0.52) 0%, rgba(0,0,0,0) 24%, rgba(0,0,0,0) 76%, rgba(0,0,0,0.52) 100%)',
            }}
          />

          {/* Fixed Center Indicator Pointer */}
          <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 flex flex-col items-center justify-between">
            <span
              className="h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent"
              style={{ borderTopColor: accentColor }}
            />
            <span
              className="w-[2px] flex-1"
              style={{ backgroundColor: accentColor, opacity: 0.9 }}
            />
            <span
              className="h-0 w-0 border-x-[5px] border-b-[6px] border-x-transparent"
              style={{ borderBottomColor: accentColor }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => nudge(0.05)}
          disabled={value >= max - 0.001}
          aria-label={`${label} 0,05 Sekunden vor`}
          className="flex h-10 w-9 shrink-0 items-center justify-center rounded-xl border transition-transform active:scale-92 disabled:opacity-30"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
};
