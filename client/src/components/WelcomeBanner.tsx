import { type ReactNode } from 'react';
import { CalendarDays, type LucideIcon } from 'lucide-react';
import { cn } from './ui';

export function formatTodayLabel(): string {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

export interface WelcomeBannerProps {
  kicker: string;
  greeting: string;
  subtitle?: string;
  dateLabel: string;
  badge?: ReactNode;
  actions?: ReactNode;
  icon: LucideIcon;
  className?: string;
}

export function WelcomeBanner({
  kicker,
  greeting,
  subtitle,
  dateLabel,
  badge,
  actions,
  icon: Icon,
  className,
}: WelcomeBannerProps) {
  return (
    <section
      style={{ background: 'var(--banner-gradient)' }}
      className={cn(
        'relative overflow-hidden rounded-3xl border border-white/20 p-6 text-white shadow-[var(--shadow-sidebar)] sm:p-7',
        className,
      )}
    >
      {/* Pure CSS/SVG decorative geometric rings (no copied 3D artwork) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 360 220"
        fill="none"
        className="pointer-events-none absolute -right-10 -top-10 h-64 w-80 opacity-20 sm:opacity-25"
      >
        <circle cx="250" cy="110" r="108" stroke="white" strokeWidth="1.5" />
        <circle cx="250" cy="110" r="76" stroke="white" strokeWidth="1.5" strokeDasharray="8 8" />
        <circle cx="250" cy="110" r="44" stroke="white" strokeWidth="2" />
        <circle cx="155" cy="48" r="12" fill="white" fillOpacity="0.24" />
        <circle cx="322" cy="176" r="18" fill="white" fillOpacity="0.18" />
      </svg>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-16 -left-16 h-48 w-48 rounded-full bg-white/10 blur-2xl"
      />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-5">
        <div className="min-w-0 max-w-2xl space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
              <CalendarDays size={13} aria-hidden />
              <span className="tabular-nums">{dateLabel}</span>
            </span>
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-white/90">
              {kicker}
            </span>
            {badge}
          </div>

          <h1 className="font-display text-2xl font-bold leading-tight tracking-tight text-white sm:text-[1.85rem]">
            {greeting}
          </h1>

          {subtitle && <p className="text-sm leading-relaxed text-white/90">{subtitle}</p>}

          {actions && <div className="flex flex-wrap items-center gap-2.5 pt-1.5">{actions}</div>}
        </div>

        <div
          aria-hidden="true"
          className="hidden h-20 w-20 shrink-0 items-center justify-center rounded-3xl border border-white/25 bg-white/15 text-white shadow-[0_12px_28px_rgba(0,0,0,0.16)] backdrop-blur-md sm:flex"
        >
          <Icon size={36} strokeWidth={1.75} />
        </div>
      </div>
    </section>
  );
}
