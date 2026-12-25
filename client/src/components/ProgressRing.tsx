import { useEffect, useId, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge, Button, Modal, cn, prefersReducedMotion } from './ui';

export interface ProgressBreakdownRow {
  label: string;
  value: string;
  sublabel?: string;
  percent?: number | null;
}

export interface ProgressBreakdownSpec {
  title: string;
  subtitle?: string;
  statusLabel?: string;
  statusTone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
  overallValue: number | null;
  overallLabel?: string;
  disclaimer?: string;
  rows: ProgressBreakdownRow[];
  note?: string;
  progressPageHref?: string;
  progressPageLabel?: string;
}

const SEGMENT_COUNT = 8;
const VIEWBOX_SIZE = 120;
const CENTER = VIEWBOX_SIZE / 2;
const RADIUS = 44;
const ANIMATION_DURATION_MS = 400;

const SEGMENT_COLORS: string[] = [
  'var(--ring-start)',
  'color-mix(in srgb, var(--ring-start) 58%, var(--ring-mid))',
  'color-mix(in srgb, var(--ring-start) 22%, var(--ring-mid))',
  'var(--ring-mid)',
  'color-mix(in srgb, var(--ring-mid) 68%, var(--ring-end))',
  'color-mix(in srgb, var(--ring-mid) 34%, var(--ring-end))',
  'var(--ring-end)',
  'color-mix(in srgb, var(--ring-end) 68%, var(--ring-start))',
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const span = Math.max(0.1, Math.min(359.99, endAngle - startAngle));
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, startAngle + span);
  const largeArc = span > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function useAnimatedValue(target: number | null): number {
  const clamped = target === null ? 0 : Math.min(100, Math.max(0, target));
  const [value, setValue] = useState<number>(() => (prefersReducedMotion() || target === null ? clamped : 0));

  useEffect(() => {
    if (target === null || prefersReducedMotion()) {
      setValue(clamped);
      return;
    }

    let frameId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / ANIMATION_DURATION_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(clamped * eased);
      if (t < 1) {
        frameId = window.requestAnimationFrame(tick);
      } else {
        setValue(clamped);
      }
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [clamped, target]);

  return value;
}

export function ProgressBreakdownModal({
  open,
  onClose,
  spec,
}: {
  open: boolean;
  onClose: () => void;
  spec: ProgressBreakdownSpec | null;
}) {
  if (!spec) {
    return (
      <Modal open={false} onClose={onClose} title="Progress Breakdown" size="sm">
        <div />
      </Modal>
    );
  }

  const displayOverall =
    spec.overallLabel ?? (spec.overallValue === null ? 'N/A' : `${Math.round(Math.min(100, Math.max(0, spec.overallValue)))}%`);

  return (
    <Modal open={open} onClose={onClose} title={spec.title} description={spec.subtitle} size="md">
      <div className="space-y-5">
        {/* Hero Summary */}
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-[var(--border-warm)] bg-[var(--bg-canvas)]/90 p-4">
          <ProgressRing
            value={spec.overallValue}
            label={`${spec.title}: ${displayOverall}`}
            displayText={spec.overallValue === null ? 'N/A' : undefined}
            size={104}
            strokeWidth={16}
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            {spec.statusLabel && <Badge tone={spec.statusTone ?? 'accent'}>{spec.statusLabel}</Badge>}
            <p className="font-display text-2xl font-bold tabular-nums text-[var(--text-ink)]">{displayOverall}</p>
            {spec.disclaimer && <p className="text-xs text-[var(--text-muted)]">{spec.disclaimer}</p>}
          </div>
        </div>

        {/* Real Breakdown Rows */}
        {spec.rows.length > 0 && (
          <div className="space-y-2.5">
            {spec.rows.map((row) => {
              const clampedRow =
                row.percent === undefined || row.percent === null ? null : Math.min(100, Math.max(0, row.percent));
              return (
                <div
                  key={row.label}
                  className="space-y-1.5 rounded-xl border border-[var(--border-warm)] bg-white/85 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--text-ink)]">{row.label}</p>
                      {row.sublabel && <p className="text-xs text-[var(--text-muted)]">{row.sublabel}</p>}
                    </div>
                    <span className="shrink-0 tabular-nums text-sm font-semibold text-[var(--text-ink)]">
                      {row.value}
                    </span>
                  </div>
                  {row.percent !== undefined && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--progress-track)] shadow-[inset_0_1px_2px_rgba(30,27,46,0.08)]">
                      {clampedRow !== null && (
                        <div
                          className="progress-fill-transition h-full rounded-full"
                          style={{
                            width: `${clampedRow}%`,
                            background: 'linear-gradient(90deg, var(--ring-start) 0%, var(--ring-mid) 52%, var(--ring-end) 100%)',
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {spec.note && (
          <p className="rounded-xl bg-[var(--bg-subtle)]/75 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
            {spec.note}
          </p>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-warm)] pt-3.5">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          {spec.progressPageHref && (
            <Link to={spec.progressPageHref} onClick={onClose}>
              <Button type="button" size="sm">
                <span>{spec.progressPageLabel ?? 'Open Progress Workspace'}</span>
                <ArrowRight size={15} className="arrow-slide-right shrink-0" aria-hidden />
              </Button>
            </Link>
          )}
        </div>
      </div>
    </Modal>
  );
}

export interface ProgressRingProps {
  value: number | null;
  label: string;
  size?: number;
  /** Stroke thickness in SVG viewBox units (120x120). */
  strokeWidth?: number;
  displayText?: string;
  /** When supplied, makes the ring a clickable button invoking this callback. */
  onClick?: () => void;
  /** Optional inline breakdown spec; if provided without onClick, clicking opens ProgressBreakdownModal automatically. */
  breakdown?: ProgressBreakdownSpec;
  className?: string;
}

export function ProgressRing({
  value,
  label,
  size = 84,
  strokeWidth = 17,
  displayText,
  onClick,
  breakdown,
  className,
}: ProgressRingProps) {
  const rawId = useId();
  const shadowId = `ring-shadow-${rawId.replace(/:/g, '')}`;
  const [modalOpen, setModalOpen] = useState(false);

  const clamped = value === null ? null : Math.min(100, Math.max(0, value));
  const animated = useAnimatedValue(clamped);
  const sweep = clamped === null ? 0 : (animated / 100) * 360;
  const segmentStep = 360 / SEGMENT_COUNT;

  const isInteractive = Boolean(onClick || breakdown);
  const resolvedText =
    displayText ?? (clamped === null ? 'N/A' : `${Math.round(animated)}%`);

  const fontSizeClass =
    size <= 54
      ? resolvedText.length > 3
        ? 'text-[10px]'
        : 'text-[11px]'
      : size <= 76
        ? resolvedText.length > 4
          ? 'text-[11px]'
          : 'text-sm'
        : size <= 94
          ? resolvedText.length > 4
            ? 'text-xs'
            : 'text-base'
          : resolvedText.length > 4
            ? 'text-base'
            : 'text-xl';

  const ringSvg = (
    <>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
        aria-hidden="true"
        className="overflow-visible"
      >
        <defs>
          <filter id={shadowId} x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="0.8" stdDeviation="1.9" floodColor="#1E1B2E" floodOpacity="0.26" />
          </filter>
        </defs>

        {/* Faint base track */}
        <circle
          cx={CENTER}
          cy={CENTER}
          r={RADIUS}
          fill="none"
          stroke="var(--progress-track)"
          strokeWidth={strokeWidth}
          opacity={0.92}
        />

        {/* Overlapping rounded-cap gradient segments */}
        {clamped !== null && sweep > 0.25 && (
          <g>
            {Array.from({ length: SEGMENT_COUNT }, (_, idx) => {
              const startDeg = idx * segmentStep;
              if (startDeg >= sweep) return null;
              const endDeg = Math.min(startDeg + segmentStep, sweep);
              if (endDeg - startDeg < 0.25) return null;
              const segColor = SEGMENT_COLORS[idx] ?? 'var(--ring-mid)';
              return (
                <path
                  key={idx}
                  d={describeArc(CENTER, CENTER, RADIUS, startDeg, endDeg)}
                  fill="none"
                  stroke="var(--ring-mid)"
                  style={{ stroke: segColor }}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  filter={`url(#${shadowId})`}
                />
              );
            })}
          </g>
        )}
      </svg>

      <span
        className={cn(
          'pointer-events-none absolute inset-0 flex items-center justify-center font-display font-bold tabular-nums tracking-tight',
          clamped === null ? 'text-[var(--text-muted)]' : 'text-[var(--text-ink)]',
          fontSizeClass,
        )}
      >
        {resolvedText}
      </span>
    </>
  );

  const handleClick = () => {
    if (onClick) {
      onClick();
    } else if (breakdown) {
      setModalOpen(true);
    }
  };

  if (isInteractive) {
    return (
      <>
        <button
          type="button"
          onClick={handleClick}
          aria-label={`${label} — Click to view breakdown`}
          title="View breakdown"
          className={cn(
            'ring-interactive relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2',
            className,
          )}
          style={{ width: size, height: size }}
        >
          {ringSvg}
        </button>
        {breakdown && !onClick && (
          <ProgressBreakdownModal open={modalOpen} onClose={() => setModalOpen(false)} spec={breakdown} />
        )}
      </>
    );
  }

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped === null ? undefined : Math.round(clamped)}
      aria-valuetext={clamped === null ? 'N/A' : `${Math.round(clamped)}%`}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      {ringSvg}
    </div>
  );
}
