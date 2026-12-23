import { type ReactNode } from 'react';
import { ProjexaMark } from '../components/ui';

const LOGIN_BG_URL = new URL('../assets/auth-bg.jpg', import.meta.url).href;

export function AuthLayout({
  title,
  subtitle,
  useWallpaper = false,
  children,
}: {
  title: string;
  subtitle?: string;
  useWallpaper?: boolean;
  children: ReactNode;
}) {
  const backdropStyle = useWallpaper
    ? {
        backgroundImage: `linear-gradient(135deg, rgba(115, 0, 57, 0.42) 0%, rgba(97, 0, 116, 0.48) 46%, rgba(15, 1, 54, 0.58) 100%), url("${LOGIN_BG_URL}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }
    : undefined;

  return (
    <div
      className="auth-gradient-bg relative flex min-h-screen min-h-[100dvh] w-full items-center justify-center overflow-x-hidden p-4 sm:p-6"
      style={backdropStyle}
    >
      <div className="page-enter relative z-10 w-full max-w-md rounded-2xl border border-white/60 bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-auth-card)] sm:p-8">
        <div className="mb-6 flex items-center gap-3.5">
          <ProjexaMark size={44} className="shrink-0 shadow-md" />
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
      </div>
    </div>
  );
}
