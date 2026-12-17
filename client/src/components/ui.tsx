import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx } from 'clsx';
import { AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: Array<string | false | null | undefined>) {
  return twMerge(clsx(inputs));
}

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-[var(--accent-primary)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]',
        secondary: 'border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-ink)] hover:bg-[var(--bg-subtle)]',
        ghost: 'text-[var(--text-ink)] hover:bg-[var(--bg-subtle)]',
      },
      size: {
        sm: 'h-8 px-3 text-sm',
        md: 'h-10 px-4 text-sm',
        icon: 'h-9 w-9',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <button className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)]',
        className,
      )}
    >
      {children}
    </div>
  );
}

const badgeTones = {
  neutral: 'bg-[var(--bg-subtle)] text-[var(--text-ink)] border-[var(--border-warm)]',
  accent: 'bg-[var(--bg-cream)] text-[#6C321E] border-[#E7C28D]',
  success: 'bg-[var(--bg-mint)] text-[#1D5B36] border-[#B6E0C5]',
  danger: 'bg-[var(--bg-blush)] text-[#8B261D] border-[#F0C2BC]',
};

export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: keyof typeof badgeTones;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
        badgeTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-ink)] placeholder:text-[var(--text-muted)] focus-visible:border-[var(--accent-primary)] focus-visible:outline-none',
        className,
      )}
      {...props}
    />
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-[var(--text-ink)]">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-[var(--text-muted)]">{hint}</p>}
    </div>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'error' | 'success';
  children: ReactNode;
}) {
  const styles =
    tone === 'error'
      ? 'border-[#F0C2BC] bg-[var(--bg-blush)] text-[#7D2119]'
      : tone === 'success'
        ? 'border-[#B6E0C5] bg-[var(--bg-mint)] text-[#1D5B36]'
        : 'border-[var(--border-warm)] bg-[var(--bg-cream)] text-[var(--text-ink)]';
  const Icon = tone === 'error' ? AlertCircle : tone === 'success' ? CheckCircle2 : Info;
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-lg border p-3 text-sm', styles)}>
      <Icon size={17} className="mt-0.5 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span
      aria-hidden
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-peach)] text-xs font-semibold text-[var(--text-ink)]"
    >
      {initials || 'U'}
    </span>
  );
}

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="flex min-h-[16rem] items-center justify-center gap-2.5 text-sm text-[var(--text-muted)]" role="status">
      <Loader2 size={18} className="animate-spin text-[var(--accent-primary)]" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load view',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="mx-auto max-w-lg space-y-3">
      <h2 className="text-base font-semibold text-[var(--text-ink)]">{title}</h2>
      <Notice tone="error">{message}</Notice>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col items-start gap-2 border-dashed bg-[var(--bg-surface)] py-8">
      <h3 className="text-base font-semibold text-[var(--text-ink)]">{title}</h3>
      <p className="max-w-prose text-sm text-[var(--text-muted)]">{description}</p>
      {action && <div className="pt-2">{action}</div>}
    </Card>
  );
}
