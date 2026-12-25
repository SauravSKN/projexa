import { type ReactNode } from 'react';
import { ChartNoAxesCombined, ShieldCheck, UsersRound } from 'lucide-react';
import { ProjexaMark } from '../components/ui';
import { VideoBackground } from '../components/VideoBackground';

export interface AuthHighlight {
  icon: typeof UsersRound;
  title: string;
  detail: string;
}

const DEFAULT_HIGHLIGHTS: AuthHighlight[] = [
  {
    icon: UsersRound,
    title: 'Three Institutional Roles',
    detail: 'Dedicated portals for Student, Mentor, and Admin',
  },
  {
    icon: ShieldCheck,
    title: 'Verified Evidence & Reviews',
    detail: 'Faculty-supervised, audit-logged workflows',
  },
  {
    icon: ChartNoAxesCombined,
    title: 'Provisional 40/40/20 Tracking',
    detail: 'Tasks, evidence, and attendance — never redistributed',
  },
];

const DEFAULT_HERO_DESCRIPTION =
  'Manage teams, tasks, verified evidence, meetings, and provisional 40/40/20 progress in one unified institutional portal.';

export function AuthLayout({
  title,
  subtitle,
  heroDescription = DEFAULT_HERO_DESCRIPTION,
  highlights = DEFAULT_HIGHLIGHTS,
  children,
}: {
  title: string;
  subtitle?: string;
  heroDescription?: string;
  highlights?: AuthHighlight[];
  children: ReactNode;
}) {
  return (
    <div className="isolate relative flex min-h-screen min-h-[100dvh] w-full overflow-x-hidden">
      <VideoBackground theme="auth" variant="auth" className="-z-10" />

      {/* Decorative ambient SVG rings layered softly over the violet video */}
      <svg
        aria-hidden="true"
        viewBox="0 0 600 600"
        fill="none"
        className="pointer-events-none fixed -bottom-32 -left-32 -z-[5] h-[36rem] w-[36rem] opacity-15"
      >
        <circle cx="300" cy="300" r="240" stroke="white" strokeWidth="1.5" />
        <circle cx="300" cy="300" r="180" stroke="white" strokeWidth="1.5" strokeDasharray="10 10" />
        <circle cx="300" cy="300" r="120" stroke="white" strokeWidth="2" />
      </svg>

      <main className="mx-auto grid w-full max-w-6xl items-center gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1.12fr_0.88fr] lg:gap-12 lg:py-12">
        {/* Left branding column (desktop split hero; compact stacked header on mobile) */}
        <section className="space-y-6 text-white">
          <div className="flex items-center gap-3.5">
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-white/15 shadow-[0_12px_28px_rgba(0,0,0,0.22)] backdrop-blur-md">
              <ProjexaMark size={34} className="shrink-0" />
            </span>
            <div>
              <p className="font-display text-xl font-bold leading-none tracking-wide text-white">
                PROJEXA
              </p>
              <p className="mt-1 text-xs font-medium uppercase tracking-[0.16em] text-white/85">
                Academic Project Workspace
              </p>
            </div>
          </div>

          <div className="max-w-lg space-y-3">
            <p className="font-display text-2xl font-bold leading-tight tracking-tight text-white sm:text-4xl">
              Faculty-supervised project management, built for clarity.
            </p>
            <p className="hidden text-sm leading-relaxed text-white/90 sm:block sm:text-base">
              {heroDescription}
            </p>
          </div>

          <ul className="hidden space-y-3 sm:block lg:max-w-md">
            {highlights.map((item) => {
              const Icon = item.icon;
              return (
                <li
                  key={item.title}
                  className="flex items-center gap-3.5 rounded-2xl border border-white/20 bg-white/10 px-4 py-3 backdrop-blur-md"
                >
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white">
                    <Icon size={18} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">{item.title}</p>
                    <p className="text-xs text-white/85">{item.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>

          <p className="hidden text-xs font-medium text-white/80 lg:block">
            Admin-provisioned accounts only · No public self-registration
          </p>
        </section>

        {/* Right frosted auth card */}
        <section
          style={{ background: 'var(--card-glass-bg-strong)' }}
          className="page-enter w-full max-w-md justify-self-center rounded-3xl border border-white/75 p-6 shadow-[var(--shadow-auth-card)] backdrop-blur-xl sm:p-8 lg:justify-self-end"
        >
          <div className="mb-6 flex items-center gap-3.5">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] shadow-sm">
              <ProjexaMark size={30} className="shrink-0" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--accent-text)]">
                PROJEXA
              </p>
              <h1 className="font-display text-xl font-bold leading-tight text-[var(--text-ink)]">
                {title}
              </h1>
            </div>
          </div>
          {subtitle && (
            <p className="-mt-3 mb-5 text-sm leading-relaxed text-[var(--text-muted)]">
              {subtitle}
            </p>
          )}
          {children}
        </section>
      </main>
    </div>
  );
}
