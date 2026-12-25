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

const VIEWBOX_SIZE = 120;
const CENTER = VIEWBOX_SIZE / 2;
const RADIUS = 46;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const ANIMATION_DURATION_MS = 400;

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
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-[var(--border-warm)] bg-[var(--bg-raised)]/80 p-4">
          <ProgressRing
            value={spec.overallValue}
            label={`${spec.title}: ${displayOverall}`}
            displayText={spec.overallValue === null ? 'N/A' : undefined}
            size={104}
            strokeWidth={13}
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
                  className="space-y-1.5 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-raised)]/70 p-3"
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
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--progress-track)] shadow-[inset_0_1px_2px_rgba(0,0,0,0.12)]">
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
          <p className="rounded-xl bg-[var(--bg-subtle)]/80 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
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
  /** Smooth ring stroke thickness in SVG viewBox units (120x120). */
  strokeWidth?: number;
  displayText?: string;
  onClick?: () => void;
  breakdown?: ProgressBreakdownSpec;
  className?: string;
}

export function ProgressRing({
  value,
  label,
  size = 84,
  strokeWidth = 13,
  displayText,
  onClick,
  breakdown,
  className,
}: ProgressRingProps) {
  const rawId = useId();
  const gradId = `ring-grad-${rawId.replace(/:/g, '')}`;
  const [modalOpen, setModalOpen] = useState(false);

  const clamped = value === null ? null : Math.min(100, Math.max(0, value));
  const animated = useAnimatedValue(clamped);
  const resolvedStroke = Math.min(15, Math.max(10, strokeWidth > 15 ? 13 : strokeWidth));
  const dashOffset = clamped === null ? CIRCUMFERENCE : CIRCUMFERENCE * (1 - animated / 100);

  const isInteractive = Boolean(onClick || breakdown);
  const resolvedText =
    displayText ?? (clamped === null ? 'N/A' : `${Math.round(animated)}%`);

  const fontSizeClass =
    size <= 54
      ? resolvedText.length > 3
        ? 'text-[10px]'
        : 'text-[11px]'
      : size <= 72
        ? resolvedText.length > 4
          ? 'text-[11px]'
          : 'text-[13px]'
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
        className="-rotate-90"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style={{ stopColor: 'var(--ring-start)' }} />
            <stop offset="52%" style={{ stopColor: 'var(--ring-mid)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--ring-end)' }} />
          </linearGradient>
        </defs>

        {/* Smooth faint track */}
        <circle
          cx={CENTER}
          cy={CENTER}
          r={RADIUS}
          fill="none"
          stroke="var(--progress-track)"
          strokeWidth={resolvedStroke}
        />

        {/* Smooth rounded-cap continuous gradient arc */}
        {clamped !== null && animated > 0.1 && (
          <circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth={resolvedStroke}
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
          />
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
            'ring-interactive relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-surface)]',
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
